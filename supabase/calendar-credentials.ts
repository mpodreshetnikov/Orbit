export interface EncryptedCalendarCredential {
  refresh_token_enc: string;
  key_version: number;
  enc_nonce: string;
}

export type CalendarKeyring = ReadonlyMap<number, Uint8Array<ArrayBuffer>>;

const encoder = new TextEncoder();

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

export function calendarKeyring(raw: string): CalendarKeyring {
  try {
    const config: unknown = JSON.parse(raw);
    if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error();
    const keys = new Map<number, Uint8Array<ArrayBuffer>>();
    for (const [version, value] of Object.entries(config)) {
      if (!/^[1-9]\d*$/.test(version) || Number(version) > 2_147_483_647) throw new Error();
      if (typeof value !== "string") throw new Error();
      const key = fromBase64(value);
      if (key.length !== 32) throw new Error();
      keys.set(Number(version), key);
    }
    if (!keys.size) throw new Error();
    return keys;
  } catch {
    throw new Error("Invalid calendar token key configuration");
  }
}

function credentialContext(version: number, accountIdentity: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`orbit:google-calendar:refresh-token:${version}:${accountIdentity}`);
}

export async function encryptCalendarRefreshToken(
  token: string,
  keys: CalendarKeyring,
  accountIdentity: string,
): Promise<EncryptedCalendarCredential> {
  const version = Math.max(...keys.keys());
  const bytes = keys.get(version);
  if (!bytes || !token || !accountIdentity) throw new Error("Cannot encrypt calendar credential");
  const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: credentialContext(version, accountIdentity) },
    key,
    encoder.encode(token),
  );
  return {
    refresh_token_enc: toBase64(new Uint8Array(ciphertext)),
    key_version: version,
    enc_nonce: toBase64(iv),
  };
}

export async function decryptCalendarRefreshToken(
  credential: EncryptedCalendarCredential,
  keys: CalendarKeyring,
  accountIdentity: string,
): Promise<string> {
  try {
    const bytes = keys.get(credential.key_version);
    const iv = fromBase64(credential.enc_nonce);
    if (!bytes || iv.length !== 12 || !accountIdentity) throw new Error();
    const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["decrypt"]);
    const plaintext = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: credentialContext(credential.key_version, accountIdentity),
      },
      key,
      fromBase64(credential.refresh_token_enc),
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
  } catch {
    throw new Error("Cannot decrypt calendar credential");
  }
}

export async function calendarWatchToken(channelId: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    {
      name: "HMAC",
      hash: "SHA-256",
    },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(channelId));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
