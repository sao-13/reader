// Everything lives in this browser's IndexedDB: book details, the files, and annotations.
let dbp;
const open = () => dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('reader', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('books', { keyPath: 'id' });
    r.result.createObjectStore('files');
    r.result.createObjectStore('annos', { keyPath: 'id' }).createIndex('book', 'bookId');
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const run = async (stores, mode, fn) => {
  const tx = (await open()).transaction(stores, mode);
  return new Promise((ok, no) => {
    const req = fn(tx);
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = tx.onabort = () => no(tx.error);
  });
};
export const db = {
  books: () => run('books', 'readonly', t => t.objectStore('books').getAll()),
  book: id => run('books', 'readonly', t => t.objectStore('books').get(id)),
  putBook: b => run('books', 'readwrite', t => t.objectStore('books').put(b)),
  addBook: (b, file) => run(['books', 'files'], 'readwrite', t => { t.objectStore('files').put(file, b.id); t.objectStore('books').put(b); }),
  file: id => run('files', 'readonly', t => t.objectStore('files').get(id)),
  // Annotations are kept when a book is removed, so importing it again brings them back.
  removeBook: id => run(['books', 'files'], 'readwrite', t => { t.objectStore('books').delete(id); t.objectStore('files').delete(id); }),
  annos: id => run('annos', 'readonly', t => id ? t.objectStore('annos').index('book').getAll(id) : t.objectStore('annos').getAll()),
  putAnno: a => run('annos', 'readwrite', t => t.objectStore('annos').put(a)),
  putAnnos: list => run('annos', 'readwrite', t => { for (const a of list) t.objectStore('annos').put(a); }),
  removeAnno: id => run('annos', 'readwrite', t => t.objectStore('annos').delete(id)),
};
