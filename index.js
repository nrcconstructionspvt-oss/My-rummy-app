const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const ADMIN_SECRET = process.env.ADMIN_SECRET || 'ADMIN123';
const rooms = {};

app.use(express.static(path.join(__dirname, 'public')));

function createDoubleDeck() {
  const suits = ['♠', '♥', '♦', '♣'];
  const values = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  let deck = [];
  for (let d = 0; d < 2; d++) {
    for (let s of suits) {
      for (let v of values) deck.push({ suit: s, value: v, id: `${d}-${s}-${v}` });
    }
    deck.push({ suit: 'JOKER', value: 'JOKER', id: `${d}-JOKER` });
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function broadcastState(roomId) {
  const room = rooms[roomId];
  if (!room) return;
  io.to(roomId).emit('gameState', {
    players: room.players.map((p, idx) => ({
      playerId: p.playerId,
      name: p.name,
      connected: p.connected,
      cardCount: p.hand.length,
      isTurn: idx === room.turnIndex
    })),
    topDiscard: room.discardPile[room.discardPile.length - 1] || null,
    wildJoker: room.wildJoker,
    deckCount: room.deck.length,
    currentTurnPlayerId: room.players[room.turnIndex]?.playerId,
    currentTurnPlayer: room.players[room.turnIndex]?.name,
    hasDrawn: room.hasDrawn,
    status: room.status,
    revealedHands: room.status === 'ENDED' ? room.players.map(p => ({ name: p.name, hand: p.hand })) : null
  });
}

io.on('connection', (socket) => {
  socket.on('joinRoom', ({ roomId, playerName, playerId }) => {
    const code = roomId.toUpperCase();
    if (!rooms[code]) {
      rooms[code] = { players: [], deck: [], discardPile: [], wildJoker: null, turnIndex: 0, hasDrawn: false, status: 'LOBBY', bannedIds: new Set() };
    }
    const room = rooms[code];
    if (room.bannedIds.has(playerId)) return socket.emit('errorMsg', 'Removed by Admin.');

    const existing = room.players.find(p => p.playerId === playerId);
    if (existing) {
      existing.socketId = socket.id;
      existing.connected = true;
      if (playerName) existing.name = playerName;
      socket.join(code);
      socket.emit('yourHand', existing.hand);
      return broadcastState(code);
    }

    if (room.players.length >= 6) return socket.emit('errorMsg', 'Room is full (max 6).');
    if (room.status !== 'LOBBY') return socket.emit('errorMsg', 'Game started. Ask admin to assign your ID.');

    room.players.push({ playerId, socketId: socket.id, name: playerName, connected: true, hand: [] });
    socket.join(code);
    broadcastState(code);
  });

  socket.on('adminAction', ({ roomId, secret, action, targetPlayerId, newPlayerId, newName }) => {
    if (secret !== ADMIN_SECRET) return socket.emit('errorMsg', 'Invalid Admin Secret');
    const code = roomId.toUpperCase();
    const room = rooms[code];
    if (!room) return;

    if (action === 'UPDATE_PLAYER') {
      const p = room.players.find(x => x.playerId === targetPlayerId);
      if (p) {
        if (newPlayerId?.trim()) p.playerId = newPlayerId.trim().toUpperCase();
        if (newName?.trim()) p.name = newName.trim();
        io.to(p.socketId).emit('idUpdated', { playerId: p.playerId, name: p.name });
      }
    }
    if (action === 'KICK_PLAYER') {
      const idx = room.players.findIndex(x => x.playerId === targetPlayerId);
      if (idx !== -1) {
        const [removed] = room.players.splice(idx, 1);
        room.bannedIds.add(targetPlayerId);
        io.to(removed.socketId).emit('kicked', 'Removed by Admin');
        if (room.turnIndex >= room.players.length) room.turnIndex = 0;
      }
    }
    if (action === 'UNBAN_ALL') room.bannedIds.clear();
    if (action === 'FORCE_SKIP' && room.players.length > 0) {
      room.hasDrawn = false;
      room.turnIndex = (room.turnIndex + 1) % room.players.length;
    }
    if (action === 'RESET_LOBBY') {
      room.status = 'LOBBY';
      room.deck = [];
      room.discardPile = [];
      room.wildJoker = null;
      room.hasDrawn = false;
      room.turnIndex = 0;
      room.players.forEach(p => { p.hand = []; });
    }
    broadcastState(code);
  });

  socket.on('startGame', (roomId) => {
    const code = roomId.toUpperCase();
    const room = rooms[code];
    if (!room || room.players.length < 2) return;
    room.deck = createDoubleDeck();
    room.wildJoker = room.deck.pop();
    room.discardPile = [room.deck.pop()];
    room.turnIndex = 0;
    room.hasDrawn = false;
    room.status = 'PLAYING';
    room.players.forEach(p => {
      p.hand = room.deck.splice(0, 13);
      io.to(p.socketId).emit('yourHand', p.hand);
    });
    broadcastState(code);
  });

  socket.on('drawCard', ({ roomId, playerId, source }) => {
    const code = roomId.toUpperCase();
    const room = rooms[code];
    if (!room || room.status !== 'PLAYING') return;
    const player = room.players[room.turnIndex];
    if (player.playerId !== playerId || room.hasDrawn) return;

    if (room.deck.length === 0 && room.discardPile.length > 1) {
      const top = room.discardPile.pop();
      room.deck = room.discardPile.sort(() => Math.random() - 0.5);
      room.discardPile = [top];
    }
    const card = source === 'DISCARD' ? room.discardPile.pop() : room.deck.pop();
    if (!card) return;
    player.hand.push(card);
    room.hasDrawn = true;
    io.to(player.socketId).emit('yourHand', player.hand);
    broadcastState(code);
  });

  socket.on('discardCard', ({ roomId, playerId, cardId }) => {
    const code = roomId.toUpperCase();
    const room = rooms[code];
    if (!room || room.status !== 'PLAYING') return;
    const player = room.players[room.turnIndex];
    if (player.playerId !== playerId || !room.hasDrawn) return;

    const idx = player.hand.findIndex(c => c.id === cardId);
    if (idx === -1) return;
    const [discarded] = player.hand.splice(idx, 1);
    room.discardPile.push(discarded);
    room.hasDrawn = false;
    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    io.to(player.socketId).emit('yourHand', player.hand);
    broadcastState(code);
  });

  socket.on('declare', (roomId) => {
    const code = roomId.toUpperCase();
    const room = rooms[code];
    if (!room || room.status !== 'PLAYING') return;
    room.status = 'ENDED';
    broadcastState(code);
  });

  socket.on('disconnect', () => {
    Object.keys(rooms).forEach(code => {
      const p = rooms[code].players.find(x => x.socketId === socket.id);
      if (p) { p.connected = false; broadcastState(code); }
    });
  });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log('Rummy App running on port ' + PORT));
