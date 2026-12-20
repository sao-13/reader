# Reader

A simple book reader that runs in your browser. No account needed.

**Use it online: https://sao-13.github.io/reader/**

Your books never leave your device. They are opened and kept in your own browser, not uploaded anywhere.

## Run it on your own computer

This also works without internet. Download this project, then double-click **Start Reader.cmd**. It opens http://localhost:4180 in your browser. Keep the small black window open while you read. It needs [Node.js](https://nodejs.org).

## Use it

- **Import** (top right), or drag files anywhere onto the page. Works with PDF, EPUB, MOBI, AZW3, FB2, CBZ, TXT and HTML. Copy-protected (DRM) store books can't be opened.
- After a file is dropped it is saved in your library straight away, with buttons to **Open** it or **Download** a copy.
- The bar under each book shows how far along you are, going by your furthest bookmark. With no bookmarks it uses the page you last read.
- The **…** under a book has **Change cover**: pick your own picture or a plain colour, or go back to the original.
- **Export** has **Everything: books, covers and notes**, one file with your whole library in it. Use it to move to another browser or computer, or as a backup: open Reader there and choose Import. Importing adds what is missing and keeps the newest version of the rest, so you can do it again any time. Things you deleted are not deleted on the other side.
- Export can also save just your notes, as a readable file or as a small backup.
- Select text to highlight it. The top bar has notes, light and text settings (Aa), bookmark and notebook.
- Select text and right-click it to bookmark that exact spot. It stays underlined in red. The ribbon button lists your bookmarks, numbered in book order. Click one to go back to it.
- Notes go anywhere, on the page or beside it: press the note button, click (or drag a box) and type. Drag a note to move it, its corner to resize it, and the round handle to draw a line to some text. Notes can be solid or see-through, minimised, or put in their own window on the desktop.
- The two-page button at the top shows two pages side by side. Press it again for one.
- The notebook is one page per book. Everything you highlight lands there with room to write under it, and the open space below is for anything else. Click a highlight to jump to it in the book. Drag the notebook's edge to make it wider, or pop it out.

| Key | Does |
| --- | --- |
| Left, Right, Space | Turn the page |
| H | Highlight the selected text with your last colour |
| S | Add a note |
| B | Bookmark |
| N | Notebook |
| Ctrl+F | Search the book |

## Where things are kept

Books and notes live in the browser you open Reader with, on this computer. A different browser has its own library, the online and own-computer versions have separate ones, and clearing that browser's site data erases it, so use Export now and then. To move your library from one to the other, export everything there and import the file here.

## For developers

Plain HTML, CSS and JavaScript with no build step. `js/start.js` makes sure the newest files are used, `js/app.js` is the interface, `js/formats.js` reads book files, `js/flowview.js` lays out reflowing books, `js/pdfview.js` shows PDFs, `js/db.js` is storage. Third-party libraries and fonts are in `vendor/` and `fonts/`, with licences in `vendor/licenses` and `vendor/pdfjs`.
