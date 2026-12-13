#!/usr/bin/env bash
set -e

echo "=================================================="
echo "  ICE & COLD STORE PRO ERP - Laptop Launcher"
echo "=================================================="

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is not installed. Install Node.js v22+ from https://nodejs.org/"
  exit 1
fi

if [ ! -f ".env" ]; then
  SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  cat > .env <<EOF
PORT=3000
NODE_ENV=production
DATABASE_PATH=./data/erp.sqlite
AUTH_SECRET=${SECRET}
EOF
  echo "Created .env with random AUTH_SECRET."
fi

if [ ! -d "node_modules" ]; then
  npm install
fi

if [ ! -d "dist" ]; then
  npm run build
fi

LAN_IP=$(node -e "const os=require('os');for(const list of Object.values(os.networkInterfaces())){for(const n of list||[]){if(n.family==='IPv4'&&!n.internal){console.log(n.address);process.exit(0);}}}" || true)
echo ""
echo "Open on this laptop:  http://localhost:3000"
if [ -n "$LAN_IP" ]; then
  echo "Share on same Wi-Fi:  http://${LAN_IP}:3000"
fi
echo ""

npm start
