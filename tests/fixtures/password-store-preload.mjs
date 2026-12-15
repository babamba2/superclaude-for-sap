// Test-only preload (`node --import <this file> scripts/sap-profile-cli.mjs …`).
// Replaces the platform, the keyring and the password window of
// scripts/lib/password-store.mjs / password-prompt.mjs so tests never touch the
// real OS store or open a window.
//   SC4SAP_FAKE_PLATFORM  win32 | darwin | linux (default: the real platform)
//   SC4SAP_FAKE_KEYRING   ok | fail | missing   (default: fail)
//   SC4SAP_FAKE_PROMPT    the password the fake window returns ('' = cancelled)
//   SC4SAP_FAKE_USER      the SAP user the fake window returns when it asks one (unset = Enter on the default)
const mode = process.env.SC4SAP_FAKE_KEYRING || 'fail';

class OkEntry {
  setPassword() {}
  deletePassword() {
    return true;
  }
}
class FailingEntry {
  setPassword() {
    throw new Error('fake keyring: access denied');
  }
  deletePassword() {
    throw new Error('fake keyring: access denied');
  }
}

globalThis.__sc4sapTestHooks = {
  platform: process.env.SC4SAP_FAKE_PLATFORM || undefined,
  Entry: mode === 'ok' ? OkEntry : mode === 'missing' ? null : FailingEntry,
  prompt: (o) => {
    const password = process.env.SC4SAP_FAKE_PROMPT || null;
    if (!o?.askUser || !password) return password;
    return { username: process.env.SC4SAP_FAKE_USER ?? o.defaultUser ?? '', password };
  },
};
