# Reader

A simple book reader that runs in your browser. No account needed.

**Use it online: https://sao-13.github.io/reader/**

Your books never leave your device. They are opened and kept in your own browser, not uploaded anywhere.

## Run it on your own computer

This also works without internet. Download this project, then double-click **Start Reader.cmd**. It opens http://localhost:4180 in your browser. Keep the small black window open while you read. It needs [Node.js](https://nodejs.org).

## Use it

- **Import** (top right), or drag files anywhere onto the page. Works with PDF, EPUB, MOBI, AZW3, FB2, CBZ, TXT and HTML. Copy-protected (DRM) store books can't be opened.
- After a file is dropped it is saved in your library straight away, with buttons to **Open** it or **Download** a copy.
- The squares above your books are the last year, one per day. The more you read that day, the stronger the green: under 10 minutes, 10 to 30, 30 to 60, an hour or more. Only time with a book open in front of you counts, and it pauses after three minutes without a click, scroll or key press.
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

## Your account

This is built but not switched on yet. The Sign up button appears once a Google client ID is added, see the end of this page.

**Sign up** puts your books, covers, notes, places and reading record in a “Reader” folder in your own Google Drive, and keeps every device you sign in on up to date. Reader can only see files it made itself, not the rest of your Drive.

- The first time, it offers to copy in the books already on that device. The originals stay, and come back when you sign out.
- Changes sync every minute or two, when you leave a book, and when you choose **Sync now** under your initial. If two devices change the same thing, the later change stays. Removing a book or note removes it everywhere.
- Google lets a web page sync for an hour at a time. After that an orange dot appears on your initial; click it and choose **Sign in again to sync**. You can keep reading and writing meanwhile, and nothing is lost.
- Signing out clears that account's books from the browser, but not from your Drive.

## Tracker

Reader can pass your progress to Tracker, a separate app on the same computer. It is off unless you connect it: open Reader at `#tracker`, for example https://sao-13.github.io/reader/#tracker, while Tracker is running. Titles, authors, progress and reading time go to `localhost:4190` on your own computer. Books and notes don't. Open the same address again to disconnect.

## Where things are kept

Books and notes live in the browser you open Reader with, on this computer. A different browser has its own library, the online and own-computer versions have separate ones, and clearing that browser's site data erases it, so use Export now and then. To move your library from one to the other, export everything there and import the file here.

## For developers

Plain HTML, CSS and JavaScript with no build step. `js/start.js` makes sure the newest files are used, `js/app.js` is the interface, `js/formats.js` reads book files, `js/flowview.js` lays out reflowing books, `js/pdfview.js` shows PDFs, `js/db.js` is storage, `js/sync.js` is sign-in and Google Drive, `js/tracker.js` is the reading calendar, `js/link.js` passes progress to Tracker. Third-party libraries and fonts are in `vendor/` and `fonts/`, with licences in `vendor/licenses` and `vendor/pdfjs`.

### Setting up Google sign-in

Sign up needs a Google client ID, made once by whoever runs the site:

1. In the [Google Cloud Console](https://console.cloud.google.com/), create a project and enable the **Google Drive API**.
2. Open **Google Auth Platform**, fill in the app name and email, choose **External**, and add the scope `https://www.googleapis.com/auth/drive.file`.
3. Under **Clients**, create a client of type **Web application**. Add `https://sao-13.github.io` and `http://localhost:4180` as **Authorized JavaScript origins**.
4. Paste the client ID into `js/config.js`.
5. Under **Audience**, press **Publish app**. Until then only the test users you list there can sign in.
