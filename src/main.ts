import * as THREE from 'three';
import { io, Socket } from 'socket.io-client';
import { World } from './World';
import { Player } from './Player';
import './style.css';

// UI Elements
const loginScreen = document.getElementById('login-screen')!;
const nicknameInput = document.getElementById('nickname') as HTMLInputElement;
const playButton = document.getElementById('play-btn')!;
const inventoryScreen = document.getElementById('inventory-screen')!;
const uiContainer = document.getElementById('ui-container')!;
const chatContainer = document.getElementById('chat-container')!;
const chatMessages = document.getElementById('chat-messages')!;
const chatInput = document.getElementById('chat-input') as HTMLInputElement;
const statsEl = document.getElementById('stats')!;

// Pause Menu Elements
const pauseMenu = document.getElementById('pause-menu')!;
const resumeBtn = document.getElementById('resume-btn')!;
const optionsBtn = document.getElementById('options-btn')!;
const exitBtn = document.getElementById('exit-btn')!;

// Options Menu Elements
const optionsMenu = document.getElementById('options-menu')!;
const backBtn = document.getElementById('back-btn')!;
const renderDistSlider = document.getElementById('render-dist-slider') as HTMLInputElement;
const renderDistVal = document.getElementById('render-dist-val')!;
const shadowQualitySelect = document.getElementById('shadow-quality') as HTMLSelectElement;
const brightnessSlider = document.getElementById('brightness-slider') as HTMLInputElement;
const brightnessVal = document.getElementById('brightness-val')!;

let socket: Socket;
let scene: THREE.Scene;
let renderer: THREE.WebGLRenderer;
let world: World;
let player: Player;
let otherPlayers: Record<string, { mesh: THREE.Mesh, label: THREE.Sprite, nickname: string }> = {};

// Day/Night Cycle
let sun: THREE.Mesh;
let dirLight: THREE.DirectionalLight;
let ambientLight: THREE.AmbientLight;
let hemiLight: THREE.HemisphereLight;

let lastTime = performance.now();
let frames = 0;
let lastFpsTime = 0;
let ping = 0;
let lastPingTime = 0;

let raycaster: THREE.Raycaster;
let highlightMesh: THREE.Mesh;
let drops: Record<string, THREE.Mesh> = {};
let particles: { mesh: THREE.Mesh, velocity: THREE.Vector3, life: number }[] = [];

interface Item {
    type: number;
    count: number;
}

// Inventory: 0-8 Hotbar, 9-35 Main Inventory
let inventory: (Item | null)[] = new Array(36).fill(null);
let craftingGrid: (Item | null)[] = new Array(9).fill(null);
let craftingResult: Item | null = null;
let cursorItem: Item | null = null;
let isWorkbenchOpen = false;
const cursorItemEl = document.createElement('div');
cursorItemEl.id = 'cursor-item';
document.body.appendChild(cursorItemEl);

let selectedSlot = 0; // 0-8

const BLOCK_NAMES: Record<number, string> = {
    1: 'Grass',
    2: 'Dirt',
    3: 'Stone',
    4: 'Wood',
    5: 'Leaves',
    6: 'Planks',
    7: 'Crafting Table',
    8: 'Stick'
};

const BLOCK_COLORS: Record<number, number> = {
    1: 0x5bac36,
    2: 0x8b5a2b,
    3: 0x808080,
    4: 0x5c4033,
    5: 0x228b22,
    6: 0xc2b280, // Planks
    7: 0xa0522d, // Crafting Table
    8: 0xdeb887  // Stick
};

function init() {
    // Setup Scene
    // Setup Scene
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x87CEEB); // Sky blue
    scene.fog = new THREE.Fog(0x87CEEB, 10, 50);

    // Lights
    // Removed old lights setup to avoid duplication
    // const ambientLight = new THREE.AmbientLight(0xcccccc);
    // scene.add(ambientLight);
    // const directionalLight = new THREE.DirectionalLight(0xffffff, 2);
    // directionalLight.position.set(1, 1, 0.5).normalize();
    // scene.add(directionalLight);

    // Renderer
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    // Enable shadow map for "AO-like" feel
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    document.body.appendChild(renderer.domElement);

    // Fog - Dynamic based on render distance
    const initialRenderDist = 4;
    scene.fog = new THREE.Fog(0x87CEEB, (initialRenderDist - 1) * 16, initialRenderDist * 16);

    // Lights - Improved for better depth
    ambientLight = new THREE.AmbientLight(0xaaaaaa, 0.6); // Slightly darker ambient
    scene.add(ambientLight);
    
    dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
    dirLight.position.set(50, 100, 50);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 2048;
    dirLight.shadow.mapSize.height = 2048;
    dirLight.shadow.camera.near = 0.5;
    dirLight.shadow.camera.far = 200;
    dirLight.shadow.camera.left = -100;
    dirLight.shadow.camera.right = 100;
    dirLight.shadow.camera.top = 100;
    dirLight.shadow.camera.bottom = -100;
    scene.add(dirLight);
    
    // Hemi light for sky/ground color diff (fake AO feel)
    hemiLight = new THREE.HemisphereLight(0x87CEEB, 0x444444, 0.6);
    scene.add(hemiLight);

    // Sun
    const sunGeo = new THREE.SphereGeometry(5, 16, 16);
    const sunMat = new THREE.MeshBasicMaterial({ color: 0xffff00 });
    sun = new THREE.Mesh(sunGeo, sunMat);
    // Fixed position: Not in zenith, but high enough (e.g. 45 degrees)
    sun.position.set(100, 150, 50); 
    scene.add(sun);
    
    // Update Light to match sun
    dirLight.position.copy(sun.position);

    // Raycaster & Highlight
    raycaster = new THREE.Raycaster();
    raycaster.far = 8; // Reach distance
    
    const highlightGeo = new THREE.BoxGeometry(1.01, 1.01, 1.01);
    const highlightMat = new THREE.MeshBasicMaterial({ 
        color: 0x000000, 
        wireframe: true, 
        transparent: true, 
        opacity: 0.5 
    });
    highlightMesh = new THREE.Mesh(highlightGeo, highlightMat);
    highlightMesh.visible = false;
    scene.add(highlightMesh);

    // Resize handler
    window.addEventListener('resize', onWindowResize, false);

    // Pause Menu Listeners
    resumeBtn.addEventListener('click', () => {
        pauseMenu.style.display = 'none';
        if (player) player.controls.lock();
    });

    exitBtn.addEventListener('click', () => {
        if (socket) socket.disconnect();
        location.reload(); // Simple reload to reset state
    });

    optionsBtn.addEventListener('click', () => {
        pauseMenu.style.display = 'none';
        optionsMenu.style.display = 'flex';
    });

    backBtn.addEventListener('click', () => {
        optionsMenu.style.display = 'none';
        pauseMenu.style.display = 'flex';
    });

    // Options Listeners
    renderDistSlider.addEventListener('input', () => {
        const val = parseInt(renderDistSlider.value);
        renderDistVal.textContent = String(val);
        if (world) {
            world.renderDistance = val;
            // Force update
            const pos = player.getPosition();
            world.updateChunks(pos.x, pos.z);
            
            // Update Fog
            if (scene.fog && scene.fog instanceof THREE.Fog) {
                scene.fog.near = (val - 1) * 16;
                scene.fog.far = val * 16;
            }
        }
    });

    shadowQualitySelect.addEventListener('change', () => {
        const val = shadowQualitySelect.value;
        if (val === 'off') {
            renderer.shadowMap.enabled = false;
        } else {
            renderer.shadowMap.enabled = true;
            if (val === 'low') {
                renderer.shadowMap.type = THREE.BasicShadowMap;
            } else {
                renderer.shadowMap.type = THREE.PCFSoftShadowMap;
            }
        }
        // Need to traverse materials to update? Usually needsUpdate is enough
        scene.traverse((child) => {
            if (child instanceof THREE.Mesh) {
                if (child.material) child.material.needsUpdate = true;
            }
        });
    });

    brightnessSlider.addEventListener('input', () => {
        const val = parseInt(brightnessSlider.value);
        brightnessVal.textContent = String(val);
        if (ambientLight) {
            ambientLight.intensity = val / 100;
        }
    });

    // UI Event Listeners
    if (playButton) {
        playButton.addEventListener('click', () => {
            const nickname = nicknameInput.value;
            if (nickname) {
                connectToServer(nickname);
                loginScreen.style.display = 'none';
                if (uiContainer) uiContainer.style.display = 'block';
            }
        });
    }

    // Lock pointer on click if game is running
    document.addEventListener('mousedown', (e) => {
        // Don't lock if menus are open
        if (pauseMenu.style.display === 'flex' || optionsMenu.style.display === 'flex') return;

        if (player && player.controls && uiContainer.style.display === 'block' && inventoryScreen.style.display === 'none') {
            if (!player.controls.isLocked) {
                player.controls.lock();
            } else {
                // Handle block interaction
                handleInteraction(e.button);
            }
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.code === 'Escape') {
            if (chatContainer.classList.contains('open')) {
                chatInput.style.display = 'none';
                chatContainer.classList.remove('open');
                chatInput.blur();
                if (player) player.controls.lock();
            } else if (inventoryScreen.style.display === 'flex') {
                closeInventory();
            } else if (optionsMenu.style.display === 'flex') {
                optionsMenu.style.display = 'none';
                pauseMenu.style.display = 'flex';
            } else if (pauseMenu.style.display === 'flex') {
                pauseMenu.style.display = 'none';
                if (player) player.controls.lock();
            } else if (uiContainer.style.display === 'block') {
                // Open pause menu
                pauseMenu.style.display = 'flex';
                if (player) player.controls.unlock();
            }
        }
        if (e.code === 'KeyE') {
            if (inventoryScreen.style.display === 'none' || inventoryScreen.style.display === '') {
                isWorkbenchOpen = false; // Default inventory
                inventoryScreen.style.display = 'flex';
                updateInventoryUI();
                if (player) player.controls.unlock();
            } else {
                closeInventory();
            }
        }
        // Hotbar selection keys 1-9
        if (e.key >= '1' && e.key <= '9') {
            selectedSlot = parseInt(e.key) - 1;
            updateHotbarUI();
        }
    });
    
    // Scroll for hotbar
    document.addEventListener('wheel', (e) => {
        if (player && player.controls.isLocked) {
            if (e.deltaY > 0) selectedSlot = (selectedSlot + 1) % 9;
            else selectedSlot = (selectedSlot - 1 + 9) % 9;
            updateHotbarUI();
        }
    });

    // Tab List
    document.addEventListener('keydown', (e) => {
        if (e.code === 'Tab') {
            e.preventDefault();
            document.getElementById('player-list')!.style.display = 'block';
            updatePlayerListUI();
        }
    });
    document.addEventListener('keyup', (e) => {
        if (e.code === 'Tab') {
            e.preventDefault();
            document.getElementById('player-list')!.style.display = 'none';
        }
    });

    // Mouse move for cursor item
    document.addEventListener('mousemove', (e) => {
        if (cursorItem) {
            cursorItemEl.style.display = 'flex';
            cursorItemEl.style.left = e.clientX + 'px';
            cursorItemEl.style.top = e.clientY + 'px';
        } else {
            cursorItemEl.style.display = 'none';
        }
    });

    // Chat Inputs
    document.addEventListener('keydown', (e) => {
        if (e.code === 'Enter') {
            if (document.activeElement === chatInput) {
                // Send message
                const msg = chatInput.value;
                if (msg) {
                    socket.emit('chatMessage', msg);
                    chatInput.value = '';
                }
                chatInput.style.display = 'none';
                chatContainer.classList.remove('open'); // Close chat
                chatInput.blur();
                if (player) player.controls.lock();
            } else {
                // Open chat
                chatInput.style.display = 'block';
                chatContainer.classList.add('open'); // Open chat
                chatInput.focus();
                if (player) player.controls.unlock();
            }
        }
    });
}

function spawnParticles(x: number, y: number, z: number, colorHex: number) {
    const geometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    const material = new THREE.MeshBasicMaterial({ color: colorHex });
    
    for (let i = 0; i < 8; i++) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(x + (Math.random() - 0.5) * 0.5, y + (Math.random() - 0.5) * 0.5, z + (Math.random() - 0.5) * 0.5);
        
        const velocity = new THREE.Vector3(
            (Math.random() - 0.5) * 5,
            (Math.random() * 5),
            (Math.random() - 0.5) * 5
        );
        
        scene.add(mesh);
        particles.push({ mesh, velocity, life: 1.0 });
    }
}

function handleInteraction(button: number) {
    if (!highlightMesh.visible) return;
    
    const pos = highlightMesh.position;
    
    if (button === 0) { // Left click - Break
        // Get block type before removing
        const type = world.getBlock(pos.x, pos.y, pos.z) || 2; // Default dirt if unknown
        
        if (type === 9) return; // Bedrock is unbreakable

        // Spawn particles
        spawnParticles(pos.x, pos.y, pos.z, BLOCK_COLORS[type] || 0xffffff);

        world.updateBlock(pos.x, pos.y, pos.z, 0);
        socket.emit('blockUpdate', { x: pos.x, y: pos.y, z: pos.z, type: 0, droppedType: type }); // 0 = remove
    } else if (button === 2) { // Right click - Place
        // Check for interaction with blocks first (e.g. Crafting Table)
        const targetType = world.getBlock(pos.x, pos.y, pos.z);
        if (targetType === 7) { // Crafting Table
            isWorkbenchOpen = true;
            inventoryScreen.style.display = 'flex';
            updateInventoryUI();
            player.controls.unlock();
            return;
        }

        // Check if we have an item in selected slot
        const item = inventory[selectedSlot];
        if (!item || item.count <= 0) return;
        
        // Find face normal to know where to place
        // We need to raycast again to get the face
        raycaster.setFromCamera(new THREE.Vector2(0, 0), player.camera);
        // Raycast against all chunk meshes
        const intersects = raycaster.intersectObjects(world.getMeshes());
        
        if (intersects.length > 0) {
            const intersect = intersects[0];
            if (intersect.face) {
                const n = intersect.face.normal;
                const targetX = pos.x + n.x;
                const targetY = pos.y + n.y;
                const targetZ = pos.z + n.z;
                
                // Don't place inside player
                const playerPos = player.getPosition();
                if (Math.abs(targetX - playerPos.x) < 0.8 && 
                    Math.abs(targetY - playerPos.y + 1) < 1.8 && 
                    Math.abs(targetZ - playerPos.z) < 0.8) {
                    return;
                }

                world.updateBlock(targetX, targetY, targetZ, item.type);
                socket.emit('blockUpdate', { x: targetX, y: targetY, z: targetZ, type: item.type });
                
                // Decrease count
                item.count--;
                if (item.count <= 0) inventory[selectedSlot] = null;
                updateInventoryUI();
                updateHotbarUI();
            }
        }
    }
}

function connectToServer(nickname: string) {
    // Connect to the same host that served the page
    // In development (Vite), we might need to specify localhost:3000 if they are on different ports
    // But for production, empty string works best (same origin)
    const isDev = window.location.hostname === 'localhost' && window.location.port !== '3000';
    const url = isDev ? 'http://localhost:3000' : undefined;
    
    socket = io(url as string);

    socket.on('connect', () => {
        console.log('Connected to server');
        socket.emit('join', nickname);
    });

    socket.on('init', (data: { id: string, seed: number, players: any, blockModifications: any, drops: any }) => {
        // Initialize World
        if (!world) world = new World(scene, data.seed);
        
        // Apply modifications
        if (data.blockModifications) {
            for (const [key, type] of Object.entries(data.blockModifications)) {
                const [x, y, z] = key.split(',').map(Number);
                world.updateBlock(x, y, z, type as number);
            }
        }

        // Spawn existing drops
        if (data.drops) {
            for (const drop of Object.values(data.drops)) {
                spawnDrop(drop);
            }
        }
        
        // Initialize Player if not exists
        if (!player) {
            player = new Player(scene, document.body, world);
            
            // Handle Pointer Lock unlock event (e.g. when pressing Escape)
            player.controls.addEventListener('unlock', () => {
                // If these are open, they handle the unlock state
                if (inventoryScreen.style.display !== 'none') return;
                if (optionsMenu.style.display !== 'none') return;
                if (chatContainer.classList.contains('open')) return;
                
                // Otherwise, show pause menu
                if (uiContainer.style.display === 'block') {
                    pauseMenu.style.display = 'flex';
                }
            });

            // Try to lock immediately if possible (might fail if too much time passed since click)
            player.controls.lock();
        }
        
        // Initialize other players
        Object.values(data.players).forEach((p: any) => {
            if (p.id !== socket.id) {
                addOtherPlayer(p);
            }
        });

        animate();
    });

    socket.on('playerJoined', (p: any) => {
        addOtherPlayer(p);
    });

    socket.on('playerMoved', (p: any) => {
        if (otherPlayers[p.id]) {
            otherPlayers[p.id].mesh.position.set(p.x, p.y, p.z);
            otherPlayers[p.id].mesh.rotation.y = p.rotation;
            // Label follows mesh automatically if added as child, but if not:
            otherPlayers[p.id].label.position.set(p.x, p.y + 2.2, p.z);
        }
    });

    socket.on('playerLeft', (id: string) => {
        if (otherPlayers[id]) {
            scene.remove(otherPlayers[id].mesh);
            scene.remove(otherPlayers[id].label);
            delete otherPlayers[id];
            updatePlayerListUI();
        }
    });
    
    socket.on('blockUpdate', (data: { x: number, y: number, z: number, type: number }) => {
        world.updateBlock(data.x, data.y, data.z, data.type);
    });

    socket.on('dropSpawned', (drop: any) => {
        spawnDrop(drop);
    });

    socket.on('dropPickedUp', (data: { dropId: string, playerId: string }) => {
        if (drops[data.dropId]) {
            scene.remove(drops[data.dropId]);
            delete drops[data.dropId];
        }
    });

    socket.on('chatMessage', (data: { nickname?: string, message: string, isSystem?: boolean }) => {
        const div = document.createElement('div');
        if (data.isSystem) {
            div.textContent = data.message;
            div.style.color = '#ffff00'; // Yellow
            div.style.fontStyle = 'italic';
        } else {
            div.textContent = `<${data.nickname}> ${data.message}`;
        }
        chatMessages.appendChild(div);
        chatMessages.scrollTop = chatMessages.scrollHeight;
    });

    socket.on('pong', () => {
        const now = performance.now();
        ping = Math.round(now - lastPingTime);
    });
}

function spawnDrop(dropData: any) {
    const geometry = new THREE.BoxGeometry(0.3, 0.3, 0.3);
    
    const color = new THREE.Color();
    if (BLOCK_COLORS[dropData.type]) {
        color.setHex(BLOCK_COLORS[dropData.type]);
    } else {
        color.setHex(0xffff00);
    }

    const material = new THREE.MeshLambertMaterial({ color: color });
    const mesh = new THREE.Mesh(geometry, material);
    // Start higher to avoid immediate collision issues
    mesh.position.set(dropData.x, dropData.y + 0.5, dropData.z);
    // Initialize physicsY to current position
    mesh.userData = { 
        id: dropData.id, 
        type: dropData.type, 
        physicsY: dropData.y + 0.5,
        velocity: 0 
    };
    scene.add(mesh);
    drops[dropData.id] = mesh;
}

function closeInventory() {
    // Return items from crafting grid to inventory
    for (let i = 0; i < 9; i++) {
        if (craftingGrid[i]) {
            addToInventory(craftingGrid[i]!.type, craftingGrid[i]!.count);
            craftingGrid[i] = null;
        }
    }
    
    // Return cursor item
    if (cursorItem) {
        addToInventory(cursorItem.type, cursorItem.count);
        cursorItem = null;
        updateCursorItemUI();
    }
    
    inventoryScreen.style.display = 'none';
    if (player) player.controls.lock();
}

function updateInventoryUI() {
    const craftingGridEl = document.getElementById('crafting-grid');
    if (craftingGridEl) {
        if (isWorkbenchOpen) {
            craftingGridEl.classList.remove('small');
        } else {
            craftingGridEl.classList.add('small');
        }
    }

    const craftingSlots = document.querySelectorAll('#crafting-grid .slot');
    const resultSlot = document.querySelector('#crafting-result') as HTMLElement;
    // const mainSlots = document.querySelectorAll('#main-inventory .slot'); // We need to generate these if they don't exist
    // const hotbarSlots = document.querySelectorAll('#hotbar-inventory .slot'); // And these

    // Helper to ensure slots exist
    const ensureSlots = (containerId: string, count: number) => {
        const container = document.getElementById(containerId);
        if (!container) return [];
        while (container.children.length < count) {
            const slot = document.createElement('div');
            slot.className = 'slot';
            slot.dataset.index = String(container.children.length);
            container.appendChild(slot);
        }
        return Array.from(container.children) as HTMLElement[];
    };

    const mainSlotEls = ensureSlots('main-inventory', 27);
    const hotbarSlotEls = ensureSlots('hotbar-inventory', 9);

    // Render Crafting Grid
    craftingGrid.forEach((item, i) => {
        if (craftingSlots[i]) renderSlot(craftingSlots[i] as HTMLElement, item, i, 'crafting');
    });

    // Render Result
    renderSlot(resultSlot, craftingResult, 0, 'result');
    // Remove old click listener for crafting result as it is handled in renderSlot now
    resultSlot.onclick = null;

    // Render Main Inventory (Indices 9-35)
    for (let i = 0; i < 27; i++) {
        renderSlot(mainSlotEls[i], inventory[9 + i], 9 + i, 'inventory');
    }

    // Render Hotbar (Indices 0-8)
    for (let i = 0; i < 9; i++) {
        renderSlot(hotbarSlotEls[i], inventory[i], i, 'inventory');
    }
    
    // Update in-game hotbar as well
    updateHotbarUI();
}

function renderSlot(slot: HTMLElement, item: Item | null, index: number, source: string) {
    slot.innerHTML = '';
    slot.removeAttribute('title');
    slot.dataset.source = source;
    slot.dataset.index = String(index);
    
    // Remove old listeners to prevent duplicates (simple way: clone node)
    const newSlot = slot.cloneNode(true) as HTMLElement;
    slot.parentNode?.replaceChild(newSlot, slot);
    slot = newSlot;

    // Mouse events for custom inventory handling
    slot.onmousedown = (e) => handleSlotClick(e, index, source);
    slot.onmouseenter = (e) => handleSlotHover(e, index, source);
    // Right click context menu disable
    slot.oncontextmenu = (e) => e.preventDefault();

    if (item) {
        const icon = document.createElement('div');
        icon.className = 'item-icon';
        icon.style.backgroundColor = '#' + (BLOCK_COLORS[item.type] || 0xffff00).toString(16).padStart(6, '0');
        
        const count = document.createElement('span');
        count.className = 'item-count';
        count.textContent = String(item.count);

        slot.appendChild(icon);
        slot.appendChild(count);
        slot.setAttribute('data-title', BLOCK_NAMES[item.type] || 'Unknown');
    }
}

function updateCursorItemUI() {
    cursorItemEl.innerHTML = '';
    if (cursorItem) {
        cursorItemEl.style.display = 'flex';
        const icon = document.createElement('div');
        icon.className = 'item-icon';
        icon.style.backgroundColor = '#' + (BLOCK_COLORS[cursorItem.type] || 0xffff00).toString(16).padStart(6, '0');
        
        const count = document.createElement('span');
        count.className = 'item-count';
        count.textContent = String(cursorItem.count);
        
        cursorItemEl.appendChild(icon);
        cursorItemEl.appendChild(count);
    } else {
        cursorItemEl.style.display = 'none';
    }
}

function handleSlotHover(e: MouseEvent, index: number, source: string) {
    // Check if Right Mouse Button is held (buttons & 2)
    if ((e.buttons & 2) && cursorItem) {
        // Place 1 logic
        let targetItem: Item | null = null;
        if (source === 'inventory') targetItem = inventory[index];
        else if (source === 'crafting') targetItem = craftingGrid[index];
        else if (source === 'result') return; // Cannot paint into result

        if (!targetItem) {
            // Place 1 into empty
            setItem(index, source, { type: cursorItem.type, count: 1 });
            cursorItem.count--;
        } else if (targetItem.type === cursorItem.type) {
            // Add 1 to existing
            targetItem.count++;
            cursorItem.count--;
        }
        
        if (cursorItem.count <= 0) cursorItem = null;
        
        checkCrafting();
        updateInventoryUI();
        updateCursorItemUI();
    }
}

function handleSlotClick(e: MouseEvent, index: number, source: string) {
    e.preventDefault();
    e.stopPropagation();
    
    // Get target item
    let targetItem: Item | null = null;
    if (source === 'inventory') targetItem = inventory[index];
    else if (source === 'crafting') targetItem = craftingGrid[index];
    else if (source === 'result') targetItem = craftingResult;

    const isLeft = e.button === 0;
    const isRight = e.button === 2;

    if (source === 'result') {
        if (targetItem && !cursorItem) {
            // Craft
            if (addToInventory(targetItem.type, targetItem.count)) { // Actually we want to pick it up to cursor usually
                 // But for simplicity, let's put it in cursor if empty
                 cursorItem = { ...targetItem };
                 consumeIngredients();
                 checkCrafting();
            }
        } else if (targetItem && cursorItem) {
             if (cursorItem.type === targetItem.type) {
                 cursorItem.count += targetItem.count;
                 consumeIngredients();
                 checkCrafting();
             }
        }
        updateInventoryUI();
        updateCursorItemUI();
        return;
    }

    if (isLeft) {
        if (!cursorItem && targetItem) {
            // Pick up stack
            cursorItem = targetItem;
            setItem(index, source, null);
        } else if (cursorItem && !targetItem) {
            // Place stack
            setItem(index, source, cursorItem);
            cursorItem = null;
        } else if (cursorItem && targetItem) {
            if (cursorItem.type === targetItem.type) {
                // Stack
                targetItem.count += cursorItem.count;
                cursorItem = null;
                // TODO: Check max stack size (64)
            } else {
                // Swap
                const temp = targetItem;
                setItem(index, source, cursorItem);
                cursorItem = temp;
            }
        }
    } else if (isRight) {
        if (!cursorItem && targetItem) {
            // Pick up half
            const half = Math.ceil(targetItem.count / 2);
            const remainder = targetItem.count - half;
            
            cursorItem = { type: targetItem.type, count: half };
            
            if (remainder > 0) {
                targetItem.count = remainder;
                setItem(index, source, targetItem);
            } else {
                setItem(index, source, null);
            }
        } else if (cursorItem && !targetItem) {
            // Place one
            const one = { type: cursorItem.type, count: 1 };
            setItem(index, source, one);
            
            cursorItem.count--;
            if (cursorItem.count <= 0) cursorItem = null;
        } else if (cursorItem && targetItem) {
            if (cursorItem.type === targetItem.type) {
                // Place one
                targetItem.count++;
                setItem(index, source, targetItem);
                
                cursorItem.count--;
                if (cursorItem.count <= 0) cursorItem = null;
            } else {
                // Swap
                const temp = targetItem;
                setItem(index, source, cursorItem);
                cursorItem = temp;
            }
        }
    }
    
    checkCrafting();
    updateInventoryUI();
    updateCursorItemUI();
}

function setItem(index: number, source: string, item: Item | null) {
    if (source === 'inventory') inventory[index] = item;
    else if (source === 'crafting') craftingGrid[index] = item;
}

// Removed old handleDrop function as we use custom click handling now
/*
function handleDrop(e: DragEvent, targetIndex: number, targetSource: string) {
    // ...
}
*/

function checkCrafting() {
    craftingResult = null;
    
    const get = (x: number, y: number) => {
        const item = craftingGrid[y * 3 + x];
        return item ? item.type : null;
    };

    // If in 2x2 mode, ensure no items are in the outer slots (indices 2, 5, 6, 7, 8)
    // Although UI hides them, we should check to be correct
    if (!isWorkbenchOpen) {
        const forbiddenIndices = [2, 5, 6, 7, 8];
        for (const i of forbiddenIndices) {
            if (craftingGrid[i]) return; // Cannot craft if items are in hidden slots
        }
    }
    
    // Wood -> 4 Planks (Any single wood)
    let woodCount = 0;
    let otherCount = 0;
    for(const item of craftingGrid) {
        if (item && item.type === 4) woodCount++;
        else if (item) otherCount++;
    }
    if (woodCount === 1 && otherCount === 0) {
        craftingResult = { type: 6, count: 4 };
    }
    
    // Planks -> Workbench (2x2)
    // Check 0,1,3,4
    if (get(0,0)===6 && get(1,0)===6 && get(0,1)===6 && get(1,1)===6) {
         // Ensure others are empty
         let othersEmpty = true;
         for(let i=0; i<9; i++) {
             if (i!==0 && i!==1 && i!==3 && i!==4 && craftingGrid[i]) othersEmpty = false;
         }
         if (othersEmpty) {
             craftingResult = { type: 7, count: 1 };
         }
    }
    
    // Planks -> Sticks (2 vertical)
    // Check 0,3
    if (get(0,0)===6 && get(0,1)===6) {
         // Ensure others empty
         let othersEmpty = true;
         for(let i=0; i<9; i++) {
             if (i!==0 && i!==3 && craftingGrid[i]) othersEmpty = false;
         }
         if (othersEmpty) craftingResult = { type: 8, count: 4 };
    }
}

function consumeIngredients() {
    // This is tricky because we need to know WHICH recipe was used.
    // But since we only have 3 simple ones, we can infer.
    
    // Wood -> Planks
    let woodCount = 0;
    for(const item of craftingGrid) {
        if (item && item.type === 4) woodCount++;
    }
    if (woodCount === 1) {
        for(let i=0; i<9; i++) {
            if (craftingGrid[i] && craftingGrid[i]!.type === 4) {
                craftingGrid[i]!.count--;
                if (craftingGrid[i]!.count <= 0) craftingGrid[i] = null;
            }
        }
        return;
    }
    
    // Planks -> Workbench (2x2 at 0,1,3,4)
    if (craftingGrid[0]?.type===6 && craftingGrid[1]?.type===6 && craftingGrid[3]?.type===6 && craftingGrid[4]?.type===6) {
        [0,1,3,4].forEach(i => {
            craftingGrid[i]!.count--;
            if (craftingGrid[i]!.count <= 0) craftingGrid[i] = null;
        });
        return;
    }
    
    // Planks -> Sticks (2 vertical at 0,3)
    if (craftingGrid[0]?.type===6 && craftingGrid[3]?.type===6) {
        [0,3].forEach(i => {
            craftingGrid[i]!.count--;
            if (craftingGrid[i]!.count <= 0) craftingGrid[i] = null;
        });
        return;
    }
}function updateHotbarUI() {
    const slots = document.querySelectorAll('#hotbar .slot');
    slots.forEach((slot, i) => {
        slot.innerHTML = '';
        if (i === selectedSlot) slot.classList.add('active');
        else slot.classList.remove('active');
        
        const item = inventory[i];
        if (item) {
            const icon = document.createElement('div');
            icon.className = 'item-icon';
            icon.style.backgroundColor = '#' + (BLOCK_COLORS[item.type] || 0xffff00).toString(16).padStart(6, '0');
            
            const count = document.createElement('span');
            count.className = 'item-count';
            count.textContent = String(item.count);
            
            slot.appendChild(icon);
            slot.appendChild(count);
        }
    });
}

function addToInventory(type: number, count: number): boolean {
    // 1. Try to stack
    for (let i = 0; i < 36; i++) {
        if (inventory[i] && inventory[i]!.type === type) {
            inventory[i]!.count += count;
            updateInventoryUI();
            return true;
        }
    }
    // 2. Try to find empty slot
    for (let i = 0; i < 36; i++) {
        if (!inventory[i]) {
            inventory[i] = { type, count };
            updateInventoryUI();
            return true;
        }
    }
    return false;
}

function addOtherPlayer(data: any) {
    const geometry = new THREE.BoxGeometry(0.6, 1.8, 0.6);
    const material = new THREE.MeshLambertMaterial({ color: 0xff0000 });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(data.x, data.y, data.z);
    scene.add(mesh);
    
    // Create Name Tag
    const nickname = data.nickname || 'Player';
    const label = createNameTag(nickname);
    label.position.set(data.x, data.y + 2.2, data.z);
    scene.add(label);

    otherPlayers[data.id] = { mesh, label, nickname };
    updatePlayerListUI();
}

function createNameTag(text: string) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    canvas.width = 256;
    canvas.height = 64;
    
    context.fillStyle = 'rgba(0, 0, 0, 0.5)';
    context.fillRect(0, 0, 256, 64);
    
    context.font = 'bold 32px Arial';
    context.fillStyle = 'white';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, 128, 32);
    
    const texture = new THREE.CanvasTexture(canvas);
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(2, 0.5, 1);
    return sprite;
}

function updatePlayerListUI() {
    const list = document.getElementById('player-list');
    if (!list) return;
    
    list.innerHTML = '';
    
    // Add self
    const selfDiv = document.createElement('div');
    selfDiv.className = 'player-list-item';
    selfDiv.textContent = (nicknameInput.value || 'You') + ' (You)';
    selfDiv.style.fontWeight = 'bold';
    list.appendChild(selfDiv);
    
    // Add others
    Object.values(otherPlayers).forEach(p => {
        const div = document.createElement('div');
        div.className = 'player-list-item';
        div.textContent = p.nickname;
        list.appendChild(div);
    });
}

function onWindowResize() {
    if (player && player.camera) {
        player.camera.aspect = window.innerWidth / window.innerHeight;
        player.camera.updateProjectionMatrix();
    }
    renderer.setSize(window.innerWidth, window.innerHeight);
}

function animate() {
    requestAnimationFrame(animate);

    const time = performance.now();
    const delta = (time - lastTime) / 1000;
    lastTime = time;

    // FPS Calculation
    frames++;
    if (time >= lastFpsTime + 1000) {
        statsEl.textContent = `FPS: ${frames} | Ping: ${ping}ms`;
        frames = 0;
        lastFpsTime = time;
        
        // Send ping
        lastPingTime = performance.now();
        if (socket) socket.emit('ping');
    }

    // Particles
    for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= delta;
        p.velocity.y -= 10 * delta; // Gravity
        p.mesh.position.addScaledVector(p.velocity, delta);
        p.mesh.rotation.x += p.velocity.z * delta;
        p.mesh.rotation.y += p.velocity.x * delta;
        
        if (p.life <= 0) {
            scene.remove(p.mesh);
            particles.splice(i, 1);
        }
    }

    if (player) {
        player.update(delta);
        
        // Update chunks based on player position
        const pos = player.getPosition();
        world.updateChunks(pos.x, pos.z);

        // Check for drop pickups
        for (const [id, mesh] of Object.entries(drops)) {
            mesh.rotation.y += delta;
            
            // Physics
            const dropRadius = 0.15;
            let physicsY = mesh.userData.physicsY;
            let velocity = mesh.userData.velocity || 0;
            
            // Apply gravity
            velocity -= 15.0 * delta; 
            physicsY += velocity * delta;
            
            // Collision Check
            const checkX = Math.round(mesh.position.x);
            const checkZ = Math.round(mesh.position.z);
            // Check block at the bottom of the drop
            const checkY = Math.floor(physicsY - dropRadius);
            
            const blockBelow = world.getBlock(checkX, checkY, checkZ);
            
            if (blockBelow) {
                const blockTop = checkY + 0.5;
                if (physicsY < blockTop + dropRadius) {
                    physicsY = blockTop + dropRadius;
                    velocity = 0;
                }
            }
            
            mesh.userData.physicsY = physicsY;
            mesh.userData.velocity = velocity;
            
            // Visual Bobbing (only if grounded)
            if (Math.abs(velocity) < 0.1) {
                 mesh.position.y = physicsY + Math.abs(Math.sin(time * 0.003)) * 0.2;
            } else {
                 mesh.position.y = physicsY;
            }
            
            if (mesh.position.distanceTo(pos) < 1.5) {
                // Pickup
                const type = mesh.userData.type;
                if (addToInventory(type, 1)) {
                    socket.emit('pickupDrop', id);
                    scene.remove(mesh);
                    delete drops[id];
                    updateInventoryUI();
                    updateHotbarUI();
                }
            }
        }

        // Raycasting for selection
        raycaster.setFromCamera(new THREE.Vector2(0, 0), player.camera);
        const intersects = raycaster.intersectObjects(world.getMeshes());
        
        if (intersects.length > 0) {
            const intersect = intersects[0];
            if (intersect.instanceId !== undefined) {
                // Get matrix of the instance to find position
                // Note: intersect.object is the specific chunk mesh
                const mesh = intersect.object as THREE.InstancedMesh;
                const matrix = new THREE.Matrix4();
                mesh.getMatrixAt(intersect.instanceId, matrix);
                const position = new THREE.Vector3();
                position.setFromMatrixPosition(matrix);
                
                highlightMesh.position.copy(position);
                highlightMesh.visible = true;
            }
        } else {
            highlightMesh.visible = false;
        }

        // Send position to server
        socket.emit('move', {
            x: player.getPosition().x,
            y: player.getPosition().y,
            z: player.getPosition().z,
            rotation: player.getRotation()
        });
    }

    renderer.render(scene, player.camera);
    lastTime = time;
}

init();