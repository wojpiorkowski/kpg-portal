# Portal KPG

Prywatny portal do nauki (studia KPG, UWr / UE Wrocław). Lekcje powstają z notesów NotebookLM.

- Logowanie kontem Google (Firebase Auth), lista kont i panel administratora w portalu (`#/admin`).
- Materiały w `data/enc/` są zaszyfrowane (ECDH P-256 + AES-GCM). Klucz do odszyfrowania jest w Firestore
  i dostają go tylko konta z listy dostępu. Reguły: `firestore.rules`.
- Dodawanie lekcji: `python3 tools/build.py <folder_z_treścią>` (folder z treścią nie trafia do repo).
