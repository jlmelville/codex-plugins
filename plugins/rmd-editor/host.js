// Only the desktop parent can select a file. An opaque frame needs "*" for
// the initial hello, which carries no document data. Pin the replying origin.
function connectHost(name, open, report) {
  const pending = new Map();
  let serial = 0;
  let origin;
  let selected = false;
  function send(message) {
    parent.postMessage({ jsonrpc: '2.0', ...message }, origin && origin !== 'null' ? origin : '*');
  }
  function request(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    });
  }
  addEventListener('message', (event) => {
    const msg = event.data;
    if (event.source !== parent || parent === window || msg?.jsonrpc !== '2.0') return;
    if (origin !== undefined && origin !== event.origin) return;
    receive(msg, event.origin);
  });
  function receive(msg, sender) {
    if (!msg.method && pending.has(msg.id)) {
      origin = sender;
      const call = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) call.reject(Error('The desktop could not complete the request.'));
      else call.resolve(msg.result);
    } else if (msg.method === 'ui/notifications/tool-input' && !selected) {
      selected = open(msg.params?.arguments?.file);
    } else if (msg.method === 'ui/resource-teardown') {
      Promise.resolve(flushPlace()).finally(() => send({ id: msg.id, result: {} }));
    }
  }
  request('ui/initialize', {
    protocolVersion: '2026-01-26',
    appInfo: { name, version: '{{version}}' },
    appCapabilities: {}
  })
    .then(() => {
      if (!selected)
        document.querySelector('#status').textContent = 'Waiting for the selected file…';
      send({ method: 'ui/notifications/initialized' });
    })
    .catch(() => report('Codex could not start this editor.'));
  return request;
}
