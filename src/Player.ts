import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { World } from './World';

export class Player {
    camera: THREE.PerspectiveCamera;
    controls: PointerLockControls;
    velocity: THREE.Vector3;
    direction: THREE.Vector3;
    moveForward: boolean = false;
    moveBackward: boolean = false;
    moveLeft: boolean = false;
    moveRight: boolean = false;
    canJump: boolean = false;
    world: World;
    
    constructor(scene: THREE.Scene, domElement: HTMLElement, world: World) {
        this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
        this.camera.position.y = 20; // Start higher
        this.world = world;
        
        this.controls = new PointerLockControls(this.camera, domElement);
        scene.add(this.camera); 

        this.velocity = new THREE.Vector3();
        this.direction = new THREE.Vector3();

        this.setupInputs();
    }

    setupInputs() {
        const onKeyDown = (event: KeyboardEvent) => {
            switch (event.code) {
                case 'ArrowUp':
                case 'KeyW':
                    this.moveForward = true;
                    break;
                case 'ArrowLeft':
                case 'KeyA':
                    this.moveLeft = true;
                    break;
                case 'ArrowDown':
                case 'KeyS':
                    this.moveBackward = true;
                    break;
                case 'ArrowRight':
                case 'KeyD':
                    this.moveRight = true;
                    break;
                case 'Space':
                    if (this.canJump === true) this.velocity.y += 15; // Adjusted jump force
                    this.canJump = false;
                    break;
            }
        };

        const onKeyUp = (event: KeyboardEvent) => {
            switch (event.code) {
                case 'ArrowUp':
                case 'KeyW':
                    this.moveForward = false;
                    break;
                case 'ArrowLeft':
                case 'KeyA':
                    this.moveLeft = false;
                    break;
                case 'ArrowDown':
                case 'KeyS':
                    this.moveBackward = false;
                    break;
                case 'ArrowRight':
                case 'KeyD':
                    this.moveRight = false;
                    break;
            }
        };

        document.addEventListener('keydown', onKeyDown);
        document.addEventListener('keyup', onKeyUp);
    }

    update(delta: number) {
        if (this.controls.isLocked === true) {
            // Friction
            this.velocity.x -= this.velocity.x * 10.0 * delta;
            this.velocity.z -= this.velocity.z * 10.0 * delta;
            this.velocity.y -= 30.0 * delta; // Gravity

            this.direction.z = Number(this.moveForward) - Number(this.moveBackward);
            this.direction.x = Number(this.moveRight) - Number(this.moveLeft);
            this.direction.normalize();

            const speed = 50.0;
            if (this.moveForward || this.moveBackward) this.velocity.z -= this.direction.z * speed * delta;
            if (this.moveLeft || this.moveRight) this.velocity.x -= this.direction.x * speed * delta;

            // Apply movement with collision detection
            this.controls.moveRight(-this.velocity.x * delta);
            if (this.checkCollision()) {
                this.controls.moveRight(this.velocity.x * delta); // Revert
                this.velocity.x = 0;
            }

            this.controls.moveForward(-this.velocity.z * delta);
            if (this.checkCollision()) {
                this.controls.moveForward(this.velocity.z * delta); // Revert
                this.velocity.z = 0;
            }
            
            this.camera.position.y += (this.velocity.y * delta);
            
            // Vertical collision (Ground/Ceiling)
            if (this.checkCollision()) {
                this.camera.position.y -= (this.velocity.y * delta); // Revert
                
                // If falling down and hit something, we are on ground
                if (this.velocity.y < 0) {
                    this.canJump = true;
                }
                this.velocity.y = 0;
            }
            
            // Simple floor check if fell out of world
            if (this.camera.position.y < -10) {
                this.velocity.y = 0;
                this.camera.position.y = 20;
                this.camera.position.x = 0;
                this.camera.position.z = 0;
            }
        }
    }

    checkCollision(): boolean {
        const playerPos = this.camera.position;
        // Player bounding box (approximate)
        const width = 0.6;
        const height = 1.8;
        
        // Check blocks around player
        // Use Math.round because blocks are centered at integer coordinates
        const minX = Math.round(playerPos.x - width / 2);
        const maxX = Math.round(playerPos.x + width / 2);
        const minY = Math.round(playerPos.y - height + 0.1); // Feet
        const maxY = Math.round(playerPos.y); // Head
        const minZ = Math.round(playerPos.z - width / 2);
        const maxZ = Math.round(playerPos.z + width / 2);

        for (let x = minX; x <= maxX; x++) {
            for (let y = minY; y <= maxY; y++) {
                for (let z = minZ; z <= maxZ; z++) {
                    if (this.world.getBlock(x, y, z)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    getPosition() {
        return this.camera.position;
    }

    getRotation() {
        return this.camera.rotation.y;
    }
}
