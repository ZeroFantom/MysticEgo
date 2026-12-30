#!/usr/bin/env bash
set -Eeuo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
target=$HOME/Downloads/MysticEgo.CloudDesk
launch=0
for arg in "$@"; do
  if [[ $arg == --launch ]]; then launch=1; elif [[ $arg == --help ]]; then echo 'bash update.sh [путь к установленному CloudDesk] [--launch]'; exit 0; else target=$arg; fi
done
[[ $EUID != 0 ]] || { echo 'Не запускайте обновление от root.' >&2; exit 1; }
[[ -f "$target/package.json" && -f "$target/backend/CloudDesk.csproj" ]] || { echo "Проект не найден: $target" >&2; exit 1; }
target=$(cd -- "$target" && pwd)
[[ "$target" != "$here" ]] || { echo 'Укажите прежнюю установку CloudDesk.' >&2; exit 1; }
[[ $(node -p 'require(process.argv[1]).name' "$target/package.json") == mysticego-clouddesk ]] || { echo 'Это не CloudDesk.' >&2; exit 1; }
if command -v dotnet >/dev/null; then export CLOUDDESK_DOTNET=$(command -v dotnet); elif [[ -x $HOME/.dotnet/dotnet ]]; then export CLOUDDESK_DOTNET=$HOME/.dotnet/dotnet; else echo 'Нет .NET SDK 10' >&2; exit 1; fi
files=(backend/CloudDesk.csproj backend/InfrastructureSetup.cs profiles/orchestra-r3.sh src/InfrastructureSetup.jsx backend/LocalPlatform.cs backend/DnsDeletion.cs backend/DeploymentBinding.cs backend/PublicDns.cs github-network-check.sh backend/GithubConnection.cs backend/Locations.cs backend/OrderSafety.cs backend/Program.cs backend/TimewebDiagnostics.cs backend/FloatingIps.cs backend/Monitor.cs backend/DeveloperSession.cs backend/Domains.cs backend/Discovery.cs backend/DnsManagement.cs desktop/main.cjs desktop/window-controls.cjs desktop/local-center.cjs desktop/preload.cjs src/LocalCenter.jsx src/main.jsx src/floating-ip-status.mjs src/Infrastructure.jsx src/Provision.jsx src/DomainPicker.jsx src/DnsCleanup.jsx src/style.css src/Appearance.jsx src/AuditPortal.jsx src/appearance-art/immersive-dark.webp src/appearance-art/immersive-light.webp src/appearance-art/simplified-dark.webp src/appearance-art/simplified-dark.svg src/appearance-art/simplified-light.webp src/appearance-art/immersive-dark-entry.webp src/appearance-art/immersive-light-entry.webp src/appearance-art/simplified-dark-entry.webp src/appearance-art/simplified-light-entry.webp src/appearance-art/immersive-dark-hero.webp src/appearance-art/immersive-light-hero.webp src/appearance-art/simplified-dark-hero.webp src/appearance-art/simplified-light-hero.webp src/appearance-art/simplified-dark-header.webp src/appearance-art/simplified-dark-sidebar.webp src/appearance-art/simplified-light-header.webp src/appearance-art/simplified-light-sidebar.webp src/appearance-art/immersive-dark-header.webp src/appearance-art/immersive-dark-sidebar.webp src/appearance-art/immersive-light-header.webp src/appearance-art/immersive-light-sidebar.webp run.sh run-windows.cmd ensure-hosts.sh ensure-hosts.ps1 orchestra-host.txt PORTABLE.md package.json README.md index.html)
backup=$(mktemp -d "$target/.backup-v046-XXXXXXXX")
for f in "${files[@]}"; do mkdir -p -- "$backup/$(dirname "$f")"; [[ ! -e "$target/$f" ]] || cp -a -- "$target/$f" "$backup/$f"; done
stage=$(mktemp -d "$target/.build-v046-XXXXXXXX")
rollback(){ local rc=$?; trap - ERR; echo "Обновление прервано. Восстанавливаем из $backup" >&2; for f in "${files[@]}"; do if [[ -e "$backup/$f" ]]; then cp -a -- "$backup/$f" "$target/$f"; else rm -f -- "$target/$f"; fi; done; for d in out dist; do if [[ -e "$backup/$d" ]]; then rm -rf -- "$target/$d"; mv -- "$backup/$d" "$target/$d"; elif [[ -e "$stage/.new-$d" ]]; then rm -rf -- "$target/$d"; fi; done; rm -rf -- "$stage"; exit "$rc"; }
trap rollback ERR
for f in "${files[@]}"; do mkdir -p -- "$target/$(dirname "$f")"; cp -- "$here/$f" "$target/$f"; done
chmod +x "$target/run.sh" "$target/github-network-check.sh"
cd -- "$target"
if [[ -f "$here/out/CloudDesk.dll" && -f "$here/dist/index.html" ]]; then
  cp -a -- "$here/out" "$here/dist" "$stage/"
else
  "$CLOUDDESK_DOTNET" publish backend/CloudDesk.csproj -c Release -o "$stage/out"
  npm install --ignore-scripts --include=dev --include=optional
  npm run build -- --outDir "$stage/dist"
fi
# Non-network IPC smoke test. No SSH key creation, cloud calls or secrets.
node - "$CLOUDDESK_DOTNET" "$stage/out/CloudDesk.dll" <<'JS'
const {spawnSync} = require('node:child_process');
const {existsSync} = require('node:fs');
const assert = require('node:assert/strict');
const [dotnet, dll] = process.argv.slice(2);
const expected = {
  'topology.selftest': {passed:2, developerChecks:5},
  'catalog.selftest': {passed:17},
  'dns.selftest': {passed:8},
  'naming.selftest': {passed:4},
  'timeweb.selftest': {passed:6},
  'github.selftest': {passed:11},
  'order.selftest': {passed:39},
  'binding.selftest': {passed:14},
  'dns.delete.selftest': {passed:11}
};
if (process.env.MYSTICEGO_CHECK_PUBLIC_DNS === '1') expected['dns.selftest'].publicPassed = 9;
// update.sh has already copied the backend modules and switched to the installed directory.
if (existsSync('backend/FloatingIps.cs')) expected['timeweb.selftest'].floatingIpChecks = 24;
const actions = ['ssh.status', ...Object.keys(expected)];
const input = actions.map(action => JSON.stringify({
  id:action, action, args:action === 'ssh.status' ? {host:'', user:'root', port:'22'} : {}
})).join('\n') + '\n';
const run = spawnSync(dotnet, [dll], {input, encoding:'utf8', timeout:15000, killSignal:'SIGKILL'});
assert.equal(run.status, 0, 'CloudDesk IPC smoke failed');
const replies = run.stdout.trim().split('\n').map(line => JSON.parse(line));
for (const action of actions) {
  const matches = replies.filter(r => r.id === action && typeof r.ok === 'boolean');
  assert.equal(matches.length, 1, action + ': missing or duplicate response');
  const [reply] = matches;
  if (action === 'ssh.status') {
    assert.ok(!reply.ok && reply.error?.includes('host'), 'Invalid SSH host was accepted');
    continue;
  }
  assert.ok(reply.ok, action + ': self-test failed');
  for (const [field,count] of Object.entries(expected[action])) {
    assert.equal(reply.result?.[field], count, action + ': unexpected ' + field);
  }
}
console.log('CloudDesk IPC smoke passed');
JS
for d in out dist; do if [[ -e "$target/$d" ]]; then mv -- "$target/$d" "$backup/$d"; else touch "$stage/.new-$d"; fi; mv -- "$stage/$d" "$target/$d"; done
trap - ERR
rm -rf -- "$stage"
echo "Обновлено до 0.5.0. Резервная копия: $backup"
echo 'Electron, ключи и токены не заменялись.'
if (( launch )); then export CLOUDDESK_RUNTIME_DIR="$(cd -- "$here/../.." && pwd -P)/runtime"; exec bash run.sh; fi
echo "Запуск: cd '$target' && bash run.sh"
