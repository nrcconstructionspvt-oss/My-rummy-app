const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const ADMIN_SECRET = process.env.ADMIN_SECRET || 'ADMIN123';
const rooms = {};

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>6-Player Rummy</title>
  <script src="/socket.io/socket.io.js"></script>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #065f46; color: white; text-align: center; }
    .box { max-width: 380px; margin: 40px auto; background: #047857; padding: 20px; border-radius: 12px; }
    input { width: 90%; padding: 10px; margin: 6px 0; border-radius: 6px; border: none; font-size: 16px; }
    button { padding: 10px 16px; border: none; border-radius: 6px; font-weight: bold; cursor: pointer; margin: 4px; }
    .btn-green { background: #16a34a; color: white; }
    .btn-red { background: #dc2626; color: white; }
    .btn-amber { background: #f59e0b; color: black; }
    .btn-blue { background: #2563eb; color: white; }
    .topbar { display: flex; justify-content: space-between; align-items: center; background: rgba(0,0,0,0.4); padding: 10px 14px; font-size: 14px; }
    .admin-box { background: #1f2937; padding: 14px; margin: 10px; border-radius: 8px; border: 1px solid #f59e0b; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
    td, th { padding: 6px; border-bottom: 1px solid #374151; }
    .players { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin: 14px; }
    .badge { background: #047857; padding: 6px 12px; border-radius: 20px; font-size: 13px; border: 1px solid #10b981; }
    .turn { border: 2px solid #ffd700; background: #064e3b; }
    .deck-area { display: flex; justify-content: center; gap: 16px; margin: 20px 0; }
    .card { width: 48px; height: 72px; background: white; color: black; border-radius: 6px; display: inline-flex; flex-direction: column; justify-content: center; align-items: center; font-weight: bold; font-size: 16px; box-shadow: 0 2px 5px rgba(0,0,0,0.4); cursor: pointer; user-select: none; margin: 3px; }
    .red { color: #dc2626; }
    .selected { transform: translateY(-12px); border: 2px solid #ffd700; }
    .hand { margin: 20px 10px; }
    .reveal { background: white; color: black; padding: 16px; margin: 16px; border-radius: 8px; text-align: left; }
  </style>
</head>
<body>
  <div id="app"></div>

  <script>
    const socket = io();
    let playerId = localStorage.getItem('rummy_id') || ('PLR-' + Math.random().toString(36).substring(2, 6).toUpperCase());
    localStorage.setItem('rummy_id', playerId);

    let state = {
      joined: false,
      roomId: '',
      name: '',
      game: null,
      hand: [],
      selectedCardId: null,
      showAdmin: false,
      adminSecret: '',
      error: ''
    };

    socket.on('gameState', (g) => { state.game = g; render(); });
    socket.on('yourHand', (h) => { state.hand = h; render(); });
    socket.on('errorMsg', (msg) => { state.error = msg; render(); });
    socket.on('kicked', (msg) => { alert(msg); state.joined = false; render(); });
    socket.on('idUpdated', ({ playerId: newId, name: newName }) => {
      playerId = newId;
      state.name = newName;
      localStorage.setItem('rummy_id', newId);
      render();
    });

    function join() {
      const idInput = document.getElementById('pid').value.trim().toUpperCase();
      const nameInput = document.getElementById('pname').value.trim();
      const roomInput = document.getElementById('proom').value.trim().toUpperCase();
      if (!idInput || !nameInput || !roomInput) return;
      playerId = idInput;
      localStorage.setItem('rummy_id', playerId);
      state.name = nameInput;
      state.roomId = roomInput;
      state.error = '';
      socket.emit('joinRoom', { roomId: state.roomId, playerName: state.name, playerId });
      state.joined = true;
      render();
    }

    function adminCmd(action, targetPlayerId = '') {
      const secret = document.getElementById('asecret')?.value || state.adminSecret;
      state.adminSecret = secret;
      const newPlayerId = targetPlayerId ? document.getElementById('id-' + targetPlayerId)?.value : '';
      const newName = targetPlayerId ? document.getElementById('name-' + targetPlayerId)?.value : '';
      socket.emit('adminAction', { roomId: state.roomId, secret, action, targetPlayerId, newPlayerId, newName });
    }

    function tapCard(cardId) {
      if (!state.selectedCardId) {
        state.selectedCardId = cardId;
      } else if (state.selectedCardId === cardId) {
        state.selectedCardId = null;
      } else {
        const i1 = state.hand.findIndex(c => c.id === state.selectedCardId);
        const i2 = state.hand.findIndex(c => c.id === cardId);
        [state.hand[i1], state.hand[i2]] = [state.hand[i2], state.hand[i1]];
        state.selectedCardId = null;
      }
      render();
    }

    function isRed(suit) { return suit === '♥' || suit === '♦'; }

    function render() {
      const root = document.getElementById('app');
      if (!state.joined) {
        root.innerHTML = \`
          <div class="box">
            <h2>6-Player Rummy</h2>
            \${state.error ? '<p style="color:#fca5a5">' + state.error + '</p>' : ''}
            <small>Your Player ID (Editable)</small>
            <input id="pid" value="\${playerId}" />
            <input id="pname" placeholder="Your Name" value="\${state.name}" />
            <input id="proom" placeholder="Room Code (e.g. GANG)" value="\${state.roomId}" />
            <button class="btn-green" onclick="join()">Join Table</button>
          </div>\`;
        return;
      }

      const g = state.game;
      const isTurn = g && g.currentTurnPlayerId === playerId;

      let adminHtml = '';
      if (state.showAdmin && g) {
        adminHtml = \`
          <div class="admin-box">
            <h4>Admin Player ID Control</h4>
            <input id="asecret" type="password" placeholder="Admin Secret (ADMIN123)" value="\${state.adminSecret}" />
            <div>
              <button class="btn-amber" onclick="adminCmd('FORCE_SKIP')">Force Skip Turn</button>
              <button class="btn-amber" onclick="adminCmd('RESET_LOBBY')">Reset Lobby</button>
              <button class="btn-blue" onclick="adminCmd('UNBAN_ALL')">Unban All</button>
            </div>
            <table>
              <tr><th>On</th><th>Name</th><th>Player ID</th><th>Action</th></tr>
              \${g.players.map(p => \`
                <tr>
                  <td>\${p.connected ? '🟢' : '🔴'}</td>
                  <td><input id="name-\${p.playerId}" value="\${p.name}" style="width:80px;padding:4px" /></td>
                  <td><input id="id-\${p.playerId}" value="\${p.playerId}" style="width:80px;padding:4px" /></td>
                  <td>
                    <button class="btn-blue" onclick="adminCmd('UPDATE_PLAYER', '\${p.playerId}')">Save</button>
                    <button class="btn-red" onclick="adminCmd('KICK_PLAYER', '\${p.playerId}')">Kick</button>
                  </td>
                </tr>\`).join('')}
            </table>
          </div>\`;
      }

      if (!g || g.status === 'LOBBY') {
        root.innerHTML = \`
          <div class="topbar">
            <span>Room: <b>\${state.roomId}</b> | ID: <code>\${playerId}</code></span>
            <button class="btn-amber" onclick="state.showAdmin=!state.showAdmin;render()">Admin</button>
          </div>
          \${adminHtml}
          <div class="box">
            <h3>Lobby (\${g ? g.players.length : 1}/6 Players)</h3>
            \${g ? g.players.map(p => \`<p>\${p.connected ? '🟢' : '🔴'} <b>\${p.name}</b> (<code>\${p.playerId}</code>)</p>\`).join('') : ''}
            <button class="btn-green" onclick="socket.emit('startGame', '\${state.roomId}')">Start Game</button>
          </div>\`;
        return;
      }

      root.innerHTML = \`
        <div class="topbar">
          <span>Room: <b>\${state.roomId}</b> | ID: <code>\${playerId}</code></span>
          <button class="btn-amber" onclick="state.showAdmin=!state.showAdmin;render()">Admin</button>
        </div>
        \${adminHtml}
        <div class="players">
          \${g.players.map(p => \`<div class="badge \${p.isTurn ? 'turn' : ''}">\${p.connected ? '🟢' : '🔴'} <b>\${p.name}</b> (\${p.cardCount})</div>\`).join('')}
        </div>

        <div class="deck-area">
          <div>
            <div><small>Wild Joker</small></div>
            <div class="card \${isRed(g.wildJoker?.suit) ? 'red' : ''}">\${g.wildJoker?.value}<br>\${g.wildJoker?.suit}</div>
          </div>
          <div onclick="\${isTurn && !g.hasDrawn ? \`socket.emit('drawCard', {roomId:'\${state.roomId}', playerId:'\${playerId}', source:'DECK'})\` : ''}">
            <div><small>Closed (\${g.deckCount})</small></div>
            <div class="card" style="background:#1e3a8a;color:white">DRAW</div>
          </div>
          <div onclick="\${isTurn && !g.hasDrawn ? \`socket.emit('drawCard', {roomId:'\${state.roomId}', playerId:'\${playerId}', source:'DISCARD'})\` : ''}">
            <div><small>Open Pile</small></div>
            <div class="card \${isRed(g.topDiscard?.suit) ? 'red' : ''}">\${g.topDiscard ? g.topDiscard.value + '<br>' + g.topDiscard.suit : '-'}</div>
          </div>
        </div>

        <div style="background:rgba(0,0,0,0.3);padding:10px;margin:10px auto;max-width:450px;border-radius:8px;">
          \${g.status === 'ENDED'
            ? \`<b>Round Over!</b> <button class="btn-blue" onclick="socket.emit('startGame', '\${state.roomId}')">Next Round</button>\`
            : isTurn
              ? (g.hasDrawn ? 'Tap a card below to select, then Discard or Declare' : 'Your Turn: Tap Closed or Open pile to Draw')
              
