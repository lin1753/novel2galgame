#!/usr/bin/env bash
set -euo pipefail

# Novel2Galgame One-Line Installer for macOS / Linux
# Usage: curl -fsSL https://raw.githubusercontent.com/lin1753/novel2galgame/main/scripts/install.sh | bash

INSTALL_DIR="${N2G_HOME:-$HOME/.novel2galgame}"
BRANCH="${N2G_BRANCH:-main}"
REPO_URL="${N2G_REPO:-https://github.com/lin1753/novel2galgame.git}"
BIN_DIR="$HOME/.local/bin"

echo "========================================"
echo "  All Novel Can Be Galgame (n2g CLI)"
echo "  macOS / Linux Installer"
echo "========================================"

if ! command -v git >/dev/null 2>&1; then
  echo "[ERROR] git is not installed. Please install git first." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js (>= 20) is not installed. Visit https://nodejs.org/ or use nvm/fnm/brew." >&2
  exit 1
fi

NODE_VER="$(node -v)"
NODE_MAJOR="${NODE_VER#v}"
NODE_MAJOR="${NODE_MAJOR%%.*}"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "[ERROR] Node.js $NODE_VER found, but >= 20 is required." >&2
  exit 1
fi
echo "[OK] Node.js $NODE_VER"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "[INFO] pnpm not found; enabling via corepack..."
  if command -v corepack >/dev/null 2>&1; then
    corepack enable || true
    corepack prepare pnpm@9.15.4 --activate || true
  fi
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "[INFO] Installing pnpm@9.15.4 via npm..."
    npm install -g pnpm@9.15.4
  fi
fi
echo "[OK] pnpm v$(pnpm --version)"

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "[1/4] Existing installation detected at $INSTALL_DIR, updating ($BRANCH)..."
  cd "$INSTALL_DIR"
  DIRTY="$(git status --porcelain | grep -vE '[[:space:]]data(/|$)' || true)"
  if [ -n "$DIRTY" ]; then
    echo "[ERROR] Uncommitted changes exist in $INSTALL_DIR. Stash or commit before re-running." >&2
    exit 1
  fi
  git fetch origin "$BRANCH"
  git checkout "$BRANCH"
  git pull --ff-only origin "$BRANCH"
else
  echo "[1/4] Cloning $REPO_URL ($BRANCH) -> $INSTALL_DIR..."
  if [ -d "$INSTALL_DIR" ] && [ -n "$(ls -A "$INSTALL_DIR" 2>/dev/null || true)" ]; then
    echo "[ERROR] $INSTALL_DIR exists and is not empty. Set N2G_HOME to a different directory." >&2
    exit 1
  fi
  git clone --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR"
  cd "$INSTALL_DIR"
fi

echo "[2/4] Installing workspace dependencies..."
pnpm install --frozen-lockfile

echo "[3/4] Building packages and workbench..."
pnpm build

echo "[4/4] Registering 'n2g' command in $BIN_DIR/n2g..."
mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/n2g" <<EOF
#!/usr/bin/env bash
exec node "$INSTALL_DIR/bin/n2g.mjs" "\$@"
EOF
chmod +x "$BIN_DIR/n2g"

echo ""
echo "========================================"
echo "  Installation Complete!"
echo "  Install Dir: $INSTALL_DIR"
echo "  Commands:"
echo "    n2g start    Start workbench (http://localhost:3002)"
echo "    n2g doctor   Check environment & DB health"
echo "    n2g update   Pull latest updates & rebuild"
echo "========================================"

case ":${PATH}:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo ""
    echo "[INFO] Add $BIN_DIR to your PATH if 'n2g' is not found:"
    echo "  export PATH=\"\$HOME/.local/bin:\$PATH\""
    ;;
esac
