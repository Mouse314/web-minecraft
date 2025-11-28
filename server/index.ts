import express from 'express';
import { createServer } from 'http';
import { Server, Socket } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: "*",
  }
});

// Serve static files from the 'dist' directory (Vite build output)
// We go up one level from 'server' to root, then into 'dist'
const distPath = path.join(__dirname, '../dist');
app.use(express.static(distPath));

interface PlayerState {
  id: string;
  x: number;
  y: number;
  z: number;
  rotation: number;
  nickname: string;
}

const players: Record<string, PlayerState> = {};
const worldSeed = 12345; // Fixed seed for consistent world generation
// Store block modifications: key "x,y,z", value: type (0 = removed)
const blockModifications: Record<string, number> = {};
// Store active drops
interface Drop {
    id: string;
    x: number;
    y: number;
    z: number;
    type: number;
}
const drops: Record<string, Drop> = {};

io.on('connection', (socket: Socket) => {
  const clientIp = socket.handshake.address;
  console.log(`Player connected: ${socket.id} from IP: ${clientIp}`);

  socket.on('join', (nickname: string) => {
    players[socket.id] = {
      id: socket.id,
      x: 0,
      y: 10,
      z: 0,
      rotation: 0,
      nickname: nickname || `Player ${socket.id.substr(0, 4)}`
    };

    // Send initial world data and existing players
    socket.emit('init', {
      id: socket.id,
      seed: worldSeed,
      players: players,
      blockModifications: blockModifications,
      drops: drops
    });

    // Broadcast new player to others
    socket.broadcast.emit('playerJoined', players[socket.id]);
    io.emit('chatMessage', { message: `${players[socket.id].nickname} joined the game`, isSystem: true });
  });

  socket.on('move', (data: { x: number, y: number, z: number, rotation: number }) => {
    if (players[socket.id]) {
      players[socket.id].x = data.x;
      players[socket.id].y = data.y;
      players[socket.id].z = data.z;
      players[socket.id].rotation = data.rotation;
      
      socket.broadcast.emit('playerMoved', {
        id: socket.id,
        ...data
      });
    }
  });

  socket.on('blockUpdate', (data: { x: number, y: number, z: number, type: number, droppedType?: number }) => {
    const key = `${data.x},${data.y},${data.z}`;
    blockModifications[key] = data.type;
    socket.broadcast.emit('blockUpdate', data);

    // If block is removed (type 0), spawn a drop
    if (data.type === 0 && data.droppedType) {
        const dropId = Math.random().toString(36).substr(2, 9);
        const drop: Drop = {
            id: dropId,
            x: data.x,
            y: data.y,
            z: data.z,
            type: data.droppedType
        };
        drops[dropId] = drop;
        io.emit('dropSpawned', drop);
    }
  });

  socket.on('pickupDrop', (dropId: string) => {
      if (drops[dropId]) {
          delete drops[dropId];
          io.emit('dropPickedUp', { dropId, playerId: socket.id });
      }
  });

  socket.on('chatMessage', (message: string) => {
      const player = players[socket.id];
      if (player) {
          io.emit('chatMessage', { nickname: player.nickname, message });
      }
  });

  socket.on('ping', () => {
      socket.emit('pong');
  });

  socket.on('disconnect', () => {
    console.log('Player disconnected:', socket.id);
    const player = players[socket.id];
    if (player) {
        io.emit('chatMessage', { message: `${player.nickname} left the game`, isSystem: true });
        delete players[socket.id];
    }
    io.emit('playerLeft', socket.id);
  });
});

const PORT = 3000;
httpServer.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
