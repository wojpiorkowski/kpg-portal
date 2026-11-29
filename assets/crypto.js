// Szyfrowanie materiałów portalu.
// Każdy plik w data/ jest zaszyfrowany kluczem publicznym (ECDH P-256 + HKDF-SHA256 + AES-256-GCM).
// Klucz publiczny leży w data/keys.json. Klucz prywatny jest w Firestore i dostają go
// tylko zalogowane konta Google z listy dostępu (reguły Firestore). Bez niego plików
// z publicznego repozytorium nie da się odczytać.

window.KPG = (() => {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const INFO = enc.encode('kpg-portal-v1');
  const MAGIC = 'KPG1';

  const b64 = {
    to: (buf) => {
      const bytes = new Uint8Array(buf);
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    },
    from: (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0)),
  };

  // Klucz prywatny (PKCS#8, base64) przychodzi z Firestore tylko dla kont z listy dostępu.
  // Importujemy go jako nieeksportowalny.
  async function importPrivate(pkcs8b64) {
    return crypto.subtle.importKey('pkcs8', b64.from(pkcs8b64), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  }

  async function decrypt(privateKey, buffer) {
    const bytes = new Uint8Array(buffer);
    if (dec.decode(bytes.subarray(0, 4)) !== MAGIC) throw new Error('Nieznany format pliku');
    const ephRaw = bytes.subarray(4, 69);
    const iv = bytes.subarray(69, 81);
    const body = bytes.subarray(81);
    const eph = await crypto.subtle.importKey('raw', ephRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: eph }, privateKey, 256);
    const hk = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    const aes = await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: INFO },
      hk,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aes, body);
  }

  return { importPrivate, decrypt, b64 };
})();
