import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { timingSafeEqual } from 'node:crypto';

const session = { sessionId: z.string().uuid() };
const element = { ...session, role: z.enum(['button','link','textbox','checkbox','radio','combobox','tab','menuitem','heading','switch','option']), name: z.string().min(1).max(300) };
export const operations = {
  desktop_capabilities: ['Report approved desktop settings capabilities', {}],
  desktop_animations_get: ['Read desktop animation preference', {}],
  desktop_animations_set: ['Enable or disable desktop animation preference', {enabled:z.boolean()}],
  desktop_colors_list: ['List KDE installed color schemes', {}],
  desktop_colors_set: ['Apply an owner-approved KDE color scheme; may affect system UI', {scheme:z.string().min(1).max(80)}],
  desktop_theme_list: ['List KDE Plasma styles', {}],
  desktop_theme_set: ['Apply an owner-approved KDE Plasma style including panel appearance', {theme:z.string().min(1).max(80)}],
  desktop_count: ['Get KDE virtual desktop count', {}],
  desktop_create: ['Create KDE virtual desktop, or send Windows shortcut only when desktop switching was locally approved', {name:z.string().min(1).max(80).optional()}],
  desktop_colors_open: ['Open Windows personalization colors settings; may take focus', {}],
  native_targets: ['List owner-approved Windows process names and settings permission', {}],
  native_attach: ['Attach only to the currently foreground owner-approved Windows window', { process: z.string().regex(/^[A-Za-z0-9_. -]{1,80}$/) }],
  native_snapshot: ['Capture the foreground window client area', session],
  native_click: ['Click client-area coordinates in the attached foreground window', { ...session, x: z.number().int().min(0).max(12000), y: z.number().int().min(0).max(12000), button: z.enum(['left','right']) }],
  native_key: ['Press a permitted non-text navigation or game key in the attached foreground window', { ...session, key: z.enum(['Enter','Escape','Tab','Space','Up','Down','Left','Right','W','A','S','D']) }],
  native_pointer_get: ['Read Windows pointer speed, not hardware DPI', {}],
  native_pointer_set: ['Set Windows pointer speed (1–20); owner must enable this in local config', { speed: z.number().int().min(1).max(20) }],
  native_vendor_launch: ['Open locally configured NVIDIA App, G HUB or MSI Center; update through official UI with owner confirmation', { vendor: z.enum(['nvidia','logitech','msicenter']) }],
  native_replay_clicks: ['Replay a locally recorded MysticEgo client-coordinate click scenario in the attached foreground window', { ...session, scenarioJson: z.string().max(16000) }],
  native_close: ['Detach from the native window without closing it', session],
  ui_session_status: ['Get local UI session and replay status', {}],
  ui_library_list: ['List locally approved scenarios for the active target', session],
  ui_library_load: ['Load a locally approved scenario into the active matching session without executing it', { ...session, libraryId: z.string().uuid() }],
  ui_targets: ['List locally configured targets', {}],
  ui_open: ['Open a visible Chromium window or configured Electron app', { kind: z.enum(['web','desktop']), target: z.string().min(1).max(2048) }],
  ui_snapshot: ['Read visible window accessibility tree (untrusted UI content)', session],
  ui_screenshot: ['Capture active window', session],
  ui_navigate: ['Navigate visible browser to an allowed URL', { ...session, url: z.string().url().max(2048) }],
  ui_click: ['Click accessible element by exact role and name', element],
  ui_fill: ['Fill accessible editable element', { ...element, value: z.string().max(4000) }],
  ui_scroll: ['Scroll visible window vertically', { ...session, deltaY: z.number().int().min(-2000).max(2000) }],
  ui_assert_visible: ['Assert accessible element is visible', element],
  ui_record_start: ['Start recording assistant click, scroll and assertion steps; no typed text', session],
  ui_record_stop: ['Stop recording and return scenario', session],
  ui_replay: ['Replay recorded steps in the same authorized session', { ...session, scenarioId: z.string().uuid() }],
  ui_scenario_export: ['Export reviewed non-secret click/scroll/assertion steps as target-bound JSON', { ...session, scenarioId: z.string().uuid() }],
  ui_scenario_import: ['Import reviewed JSON for the same configured target; does not execute it', { ...session, scenarioJson: z.string().max(24000) }],
  ui_replay_cancel: ['Cancel a running UI scenario before the next action', session],
  ui_close: ['Close controlled window and session', session]
};
export function makeMcp(service, requestSignal) {
  const server = new McpServer({ name: 'mysticego-ui-automation', version: '0.1.0' });
  for (const [name, [description, inputSchema]] of Object.entries(operations)) {
    server.registerTool(name, { description, inputSchema }, async args => {
      try {
        const result = await service.run(name, args, requestSignal);
        return { content: result.image
          ? [{ type: 'image', data: result.image, mimeType: 'image/png' }]
          : [{ type: 'text', text: JSON.stringify(result) }] };
      } catch { return { isError: true, content: [{ type: 'text', text: 'Operation failed: check target, session, element or local executor logs.' }] }; }
    });
  }
  return server;
}
export function mapController(app, service, token, binding=null) {
  app.use((req,res,next) => {
    res.setHeader('Cache-Control','no-store');
    if (!['127.0.0.1:1247','localhost:1247'].includes(req.headers.host) || req.headers.origin ||
        Object.keys(req.headers).some(key=>key==='forwarded'||key.startsWith('x-forwarded-')||key.startsWith('x-original-')))
      return res.sendStatus(403);
    const actual = Buffer.from(req.headers.authorization ?? '');
    const expected = Buffer.from('Bearer ' + token);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return res.sendStatus(401);
    next();
  });
  // In bound mode the legacy routes do not exist; a legacy bridge cannot bypass binding.
  const prefix=binding?'/auth-bound':'';
  async function admitted(req,res,signal){
    if(!binding)return true;
    const ok=await binding.admit(req.headers['x-mystic-account-bearer'],signal);
    if(!ok&&!res.destroyed&&!res.headersSent)res.sendStatus(403);
    return ok;
  }
  app.post(prefix+'/api/v1/ui/:operation', async (req,res) => {
    const op = req.params.operation;
    if (!Object.hasOwn(operations, op)) return res.sendStatus(404);
    const parsed = z.object(operations[op][1]).strict().safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid arguments' });
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    if(!await admitted(req,res,abort.signal))return;
    try { res.json(await service.run(op, parsed.data, abort.signal)); }
    catch { if (!res.destroyed&&!res.headersSent) res.status(409).json({ error: 'UI operation failed' }); }
  });
  app.post(prefix+'/mcp', async (req,res) => {
    const abort = new AbortController();
    res.on('close',()=>{if(!res.writableFinished)abort.abort();});
    if(!await admitted(req,res,abort.signal))return;
    const server = makeMcp(service, abort.signal);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { if (!res.writableFinished) abort.abort(); void server.close().catch(() => {}); });
    try { await server.connect(transport); await transport.handleRequest(req,res,req.body); }
    catch { if (!res.headersSent) res.sendStatus(500); }
  });
  app.all(prefix+'/mcp', (_req,res) => res.sendStatus(405));
}
