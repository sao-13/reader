// Browsers may keep an old copy of these files for a while after an update, so check each one is current before starting.
const files = ['app', 'backup', 'db', 'flowview', 'formats', 'notes', 'pdfview'];
await Promise.all(files.map(f => fetch(new URL(f + '.js', import.meta.url), { cache: 'no-cache' }).then(r => r.arrayBuffer()).catch(() => { /* offline: use the saved copy */ })));
import('./app.js');
