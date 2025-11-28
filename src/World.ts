import * as THREE from 'three';
import { createNoise2D } from 'simplex-noise';

// Simple seeded random function (Alea)
function alea(seed: number) {
    let s = seed;
    return () => {
        s = Math.sin(s) * 10000;
        return s - Math.floor(s);
    };
}

export class World {
    scene: THREE.Scene;
    noise2D: (x: number, y: number) => number;
    
    // Chunk management
    chunks: Map<string, THREE.InstancedMesh> = new Map();
    chunkSize = 16;
    renderDistance = 4; // Radius in chunks (Reduced from 8 for optimization)
    seed: number;
    
    // Block data storage (global map for simplicity in collision, though chunk-based is better)
    // Key: "x,y,z", Value: type
    blocks: Map<string, number> = new Map();
    
    // Per-chunk modifications for faster generation
    // Key: chunkKey, Value: Map<"x,y,z", type>
    chunkModifications: Map<string, Map<string, number>> = new Map();

    // Material & Geometry shared across chunks
    geometry: THREE.BoxGeometry;
    material: THREE.MeshLambertMaterial;
    
    // Helper
    dummy: THREE.Object3D;

    constructor(scene: THREE.Scene, seed: number) {
        this.scene = scene;
        this.seed = seed;
        const randomFunc = alea(seed);
        this.noise2D = createNoise2D(randomFunc); 
        this.dummy = new THREE.Object3D();

        this.geometry = new THREE.BoxGeometry(1, 1, 1);
        this.material = new THREE.MeshLambertMaterial({ color: 0xffffff });
        
        // Initial generation around 0,0
        this.updateChunks(0, 0);
    }

    updateChunks(playerX: number, playerZ: number) {
        const currentChunkX = Math.floor(playerX / this.chunkSize);
        const currentChunkZ = Math.floor(playerZ / this.chunkSize);

        const activeChunks = new Set<string>();

        for (let x = -this.renderDistance; x <= this.renderDistance; x++) {
            for (let z = -this.renderDistance; z <= this.renderDistance; z++) {
                const cx = currentChunkX + x;
                const cz = currentChunkZ + z;
                const key = `${cx},${cz}`;
                activeChunks.add(key);

                if (!this.chunks.has(key)) {
                    this.generateChunk(cx, cz);
                }
            }
        }

        // Unload far chunks
        for (const [key, mesh] of this.chunks.entries()) {
            if (!activeChunks.has(key)) {
                this.scene.remove(mesh);
                mesh.dispose(); // Clean up GPU memory
                this.chunks.delete(key);
                // Note: We are NOT removing blocks from this.blocks map to keep collision working 
                // and state preserved if we come back. In a real game, we'd serialize/deserialize.
            }
        }
    }

    generateChunk(chunkX: number, chunkZ: number) {
        const startX = chunkX * this.chunkSize;
        const startZ = chunkZ * this.chunkSize;
        const endX = startX + this.chunkSize;
        const endZ = startZ + this.chunkSize;

        const instances: { x: number, y: number, z: number, type: number }[] = [];

        for (let x = startX; x < endX; x++) {
            for (let z = startZ; z < endZ; z++) {
                // Generate height
                const noise = this.noise2D(x * 0.05, z * 0.05);
                const height = Math.floor(noise * 10) + 5;
                
                // Fill from bottom up to height, ensuring we start low enough to avoid holes
                // We'll fill from -5 up to height.
                const bottomY = -5;

                for (let y = bottomY; y <= height; y++) {
                    let type = 2; // Dirt
                    if (y === height) type = 1; // Grass
                    if (y < height - 3) type = 3; // Stone
                    if (y <= 0) type = 3; // Deep stone/bedrock
                    if (y === bottomY) type = 9; // Bedrock

                    // Check if block was modified (removed or changed)
                    const key = `${x},${y},${z}`;
                    if (this.blocks.has(key)) {
                        const storedType = this.blocks.get(key)!;
                        if (storedType !== 0) {
                            instances.push({ x, y, z, type: storedType });
                        }
                    } else {
                        // New generation
                        instances.push({ x, y, z, type });
                        this.blocks.set(key, type);
                    }
                    
                    // Trees (deterministic generation)
                    // Use a pseudo-random hash based on coordinates
                    if (y === height) {
                        const treeHash = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453);
                        const shouldSpawnTree = (treeHash - Math.floor(treeHash)) > 0.98;
                        
                        if (shouldSpawnTree && x > startX + 2 && x < endX - 2 && z > startZ + 2 && z < endZ - 2) {
                            this.generateTree(x, y + 1, z, instances);
                        }
                    }
                }
            }
        }
        
        // Add modifications that are outside the terrain loop range
        const chunkKey = `${chunkX},${chunkZ}`;
        if (this.chunkModifications.has(chunkKey)) {
            const mods = this.chunkModifications.get(chunkKey)!;
            for (const [key, type] of mods.entries()) {
                if (type !== 0) {
                    const [mx, my, mz] = key.split(',').map(Number);
                    // Check if this block was already added?
                    // The terrain loop covers x: startX..endX, z: startZ..endZ
                    // y: -5 .. height
                    // We need to recalculate height for this specific x,z to know if we skipped it
                    // OR simpler: just check if we already added it to instances?
                    // Checking instances array is O(N).
                    // Better: Recalculate height.
                    const noise = this.noise2D(mx * 0.05, mz * 0.05);
                    const height = Math.floor(noise * 10) + 5;
                    const bottomY = -5;
                    
                    if (my > height || my < bottomY) {
                        instances.push({ x: mx, y: my, z: mz, type });
                    }
                }
            }
        }

        // Create InstancedMesh for this chunk
        if (instances.length > 0) {
            const mesh = new THREE.InstancedMesh(this.geometry, this.material, instances.length);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage); // Static because we rebuild on change usually

            instances.forEach((data, i) => {
                this.dummy.position.set(data.x, data.y, data.z);
                this.dummy.updateMatrix();
                mesh.setMatrixAt(i, this.dummy.matrix);
                
                const color = new THREE.Color();
                switch (data.type) {
                    case 1: color.setHex(0x5bac36); break;
                    case 2: color.setHex(0x8b5a2b); break;
                    case 3: color.setHex(0x808080); break;
                    case 4: color.setHex(0x5c4033); break;
                    case 5: color.setHex(0x228b22); break;
                    case 6: color.setHex(0xc2b280); break; // Planks
                    case 7: color.setHex(0xa0522d); break; // Crafting Table
                    case 8: color.setHex(0xdeb887); break; // Stick (if placed)
                    case 9: color.setHex(0x1a1a1a); break; // Bedrock
                    default: color.setHex(0xff00ff); break;
                }
                mesh.setColorAt(i, color);
            });

            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
            
            this.scene.add(mesh);
            this.chunks.set(`${chunkX},${chunkZ}`, mesh);
        }
    }

    generateTree(x: number, y: number, z: number, instances: any[]) {
        // Trunk
        for (let i = 0; i < 4; i++) {
            this.addBlockToChunk(x, y + i, z, 4, instances);
        }
        // Leaves
        for (let lx = x - 2; lx <= x + 2; lx++) {
            for (let lz = z - 2; lz <= z + 2; lz++) {
                for (let ly = y + 2; ly <= y + 4; ly++) {
                    if (Math.abs(lx - x) + Math.abs(lz - z) + Math.abs(ly - (y + 2)) < 4) {
                         this.addBlockToChunk(lx, ly, lz, 5, instances);
                    }
                }
            }
        }
    }

    addBlockToChunk(x: number, y: number, z: number, type: number, instances: any[]) {
        const key = `${x},${y},${z}`;
        let finalType = type;
        
        if (this.blocks.has(key)) {
            finalType = this.blocks.get(key)!;
        } else {
            this.blocks.set(key, type);
        }

        // If the block is not removed (0), add it to the mesh
        if (finalType !== 0) {
            instances.push({ x, y, z, type: finalType });
        }
    }

    // Called when a block is added/removed dynamically
    updateBlock(x: number, y: number, z: number, type: number) {
        const key = `${x},${y},${z}`;
        if (type === 0) {
            this.blocks.delete(key); // Or set to 0 if we want to remember it was removed
            this.blocks.set(key, 0);
        } else {
            this.blocks.set(key, type);
        }

        // Update chunk modifications
        const chunkX = Math.floor(x / this.chunkSize);
        const chunkZ = Math.floor(z / this.chunkSize);
        const chunkKey = `${chunkX},${chunkZ}`;
        
        if (!this.chunkModifications.has(chunkKey)) {
            this.chunkModifications.set(chunkKey, new Map());
        }
        this.chunkModifications.get(chunkKey)!.set(key, type);

        // Rebuild the chunk containing this block
        if (this.chunks.has(chunkKey)) {
            const oldMesh = this.chunks.get(chunkKey)!;
            this.scene.remove(oldMesh);
            oldMesh.dispose();
            this.chunks.delete(chunkKey);
            this.generateChunk(chunkX, chunkZ);
        }
    }

    getBlock(x: number, y: number, z: number) {
        const val = this.blocks.get(`${x},${y},${z}`);
        return val && val !== 0 ? val : undefined;
    }
    
    // Helper for raycasting against all chunks
    getMeshes() {
        return Array.from(this.chunks.values());
    }
}
