const protocol = require('protocol');
// Only Codex can select a document or write its text. Page content is never
// a messaging peer. The initial handshake must also work in an opaque frame.
function connect(onOpen) {
  const pending = new Map();
  let nextId = 0,
    origin,
    file;
  function send(message) {
    parent.postMessage({ jsonrpc: '2.0', ...message }, origin && origin !== 'null' ? origin : '*');
  }
  function request(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    });
  }
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (parent === window || event.source !== parent || msg?.jsonrpc !== '2.0') return;
    if (origin !== undefined && event.origin !== origin) return;
    if (!msg.method && pending.has(msg.id)) {
      origin = event.origin;
      const call = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) call.reject(new Error('Host request failed.'));
      else call.resolve(msg.result);
    } else handleNotification(msg);
  });
  function handleNotification(msg) {
    if (msg.method === 'ui/notifications/tool-input' && !file) {
      const selected = msg.params?.arguments?.file;
      if (!selected?.resourceUri || !protocol.supports(selected.name)) return;
      file = selected;
      onOpen(selected);
    } else if (msg.method === 'ui/resource-teardown') send({ id: msg.id, result: {} });
  }
  async function initialize() {
    await request('ui/initialize', {
      protocolVersion: '2026-01-26',
      appInfo: { name: 'web-editor', version: '{{version}}' },
      appCapabilities: {}
    });
    send({ method: 'ui/notifications/initialized' });
  }
  async function tool(name, args = {}) {
    const result = await request('tools/call', { name, arguments: args });
    if (result.isError) throw Error('Local helper unavailable.');
    return result._meta;
  }
  async function read() {
    const uri = file.resourceUri;
    const result = await request('resources/read', {
      uri,
      _meta: { 'openai/resource': { representation: 'text' } }
    });
    const resource = result.contents.find((item) => item.uri === uri);
    if (typeof resource?.text !== 'string') throw Error();
    const meta = resource._meta?.['openai/resource'];
    return { text: resource.text, etag: meta?.writable === true && meta.etag };
  }
  function write(text, etag) {
    return request('openai/resources/write', { uri: file.resourceUri, ifMatch: etag, text });
  }
  return {
    initialize,
    read,
    write,
    baseline: () => tool(protocol.review),
    assets: (refs) => tool(protocol.assets, { refs })
  };
}
module.exports = { connect };
