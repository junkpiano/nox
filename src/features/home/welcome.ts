import type { PubkeyHex } from '../../../types/nostr';
import { showKeyBackupNotice } from '../../common/key-backup.js';
import { isNativeRuntime } from '../../common/native-http.js';
import { connectRemoteSigner } from '../../common/remote-signer.js';
import {
  beginSignedInSession,
  InvalidPublicKeyError,
  startReadOnlySession,
} from '../../common/session.js';

interface ShowInputFormOptions {
  output: HTMLElement | null;
  profileSection: HTMLElement | null;
  composeButton: HTMLElement | null;
  updateLogoutButton: (composeButton: HTMLElement | null) => void;
  clearSessionPrivateKey: () => void;
  setSessionPrivateKeyFromRaw: (rawKey: string) => PubkeyHex;
  handleRoute: () => void;
}

interface WindowWithNostr extends Window {
  nostr?: {
    getPublicKey: () => Promise<string>;
  };
}

export async function showInputForm(
  options: ShowInputFormOptions,
): Promise<void> {
  const postsHeader: HTMLElement | null =
    document.getElementById('posts-header');
  if (postsHeader) {
    postsHeader.style.display = 'none';
  }

  if (options.profileSection) {
    options.profileSection.innerHTML = '';
    options.profileSection.className = '';
  }

  if (!options.output) {
    return;
  }

  // The same page is drawn in a browser and in the desktop app, and the key
  // lands somewhere different in each: localStorage on the web, the OS
  // credential store under Tauri, or localStorage again if that store fails.
  // The note promises only what both paths keep: the device.
  const storageNote: string = isNativeRuntime()
    ? 'Stored on this device. Signing out deletes it.'
    : 'Stored in this browser only, which is less secure than an extension. Signing out deletes it.';

  options.output.innerHTML = `
      <section class="nox-landing" aria-labelledby="landing-title">
        <div class="nox-landing-brand">
          <p class="nox-landing-mark" role="img" aria-label="Oboro">
            <svg class="nox-landing-moon" viewBox="182 182 660 660" aria-hidden="true">
              <circle cx="512" cy="512" r="330" fill="#f2e6c4"/>
              <g class="nox-landing-haze" fill="none">
                <path stroke-width="30" d="M-368 560C-288 533 -228 533 -148 560C-68 587 -8 587 72 560C152 533 212 533 292 560C372 587 432 587 512 560C592 533 652 533 732 560C812 587 872 587 952 560"/>
                <path stroke-width="42" d="M-368 655C-288 628 -228 628 -148 655C-68 682 -8 682 72 655C152 628 212 628 292 655C372 682 432 682 512 655C592 628 652 628 732 655C812 682 872 682 952 655"/>
                <path stroke-width="56" d="M-368 755C-288 728 -228 728 -148 755C-68 782 -8 782 72 755C152 728 212 728 292 755C372 782 432 782 512 755C592 728 652 728 732 755C812 782 872 782 952 755"/>
              </g>
            </svg><span aria-hidden="true">boro</span>
          </p>
        </div>

        <div class="nox-landing-body">
          <h1 id="landing-title" class="nox-landing-title">Start reading in one tap.</h1>
          <p class="nox-landing-lede">Oboro opens Nostr, the open social network. No account, no email.</p>

          <button id="welcome-global" class="nox-primary-button nox-landing-cta">Start reading</button>
          <p class="nox-auth-note nox-landing-source">
            Oboro has no server that stores your data. Link previews pass through a proxy.
            Both are open source:
            <a href="https://github.com/junkpiano/nox" target="_blank" rel="noopener noreferrer">Oboro</a>,
            <a href="https://github.com/junkpiano/nostr-proxy" target="_blank" rel="noopener noreferrer">proxy</a>.
          </p>

          <div class="nox-landing-signin">
            <h2 class="nox-landing-label">Already on Nostr?</h2>
            <button id="welcome-login" class="nox-secondary-button nox-landing-cta">Connect extension</button>
            <p class="nox-auth-note">Your secret key stays in the extension.</p>

            <details class="nox-reveal">
              <summary class="nox-reveal-summary">Browse as a public key</summary>
              <div class="nox-reveal-body space-y-2">
                <label for="public-key-input" class="sr-only">Public key to browse as</label>
                <div class="flex flex-col sm:flex-row gap-2">
                  <input id="public-key-input" type="text" autocomplete="off" spellcheck="false" placeholder="npub1… or 64-character hex"
                    class="nox-input px-4 py-3 text-sm" />
                  <button id="public-key-browse" class="nox-secondary-button py-3 px-5 whitespace-nowrap">
                    Browse
                  </button>
                </div>
                <p id="public-key-error" class="nox-auth-error" hidden></p>
                <p class="nox-auth-note">A public key is safe to share. Browsing shows what that key sees; nothing can be posted.</p>
              </div>
            </details>

            <details class="nox-reveal">
              <summary class="nox-reveal-summary">I use a signer app</summary>
              <div class="nox-reveal-body space-y-2">
                <p class="nox-auth-note">Your key stays in the signer (Amber, nsec.app and others). Oboro asks it to sign.</p>
                <label for="bunker-input" class="sr-only">Signer address</label>
                <div class="flex flex-col sm:flex-row gap-2">
                  <input id="bunker-input" type="text" autocomplete="off" spellcheck="false" placeholder="bunker://… or name@domain"
                    class="nox-input px-4 py-3 text-sm" />
                  <button id="bunker-connect" class="nox-secondary-button py-3 px-5 whitespace-nowrap">
                    Connect
                  </button>
                </div>
                <p id="bunker-status" class="nox-auth-note" role="status" hidden></p>
              </div>
            </details>

            <details class="nox-reveal">
              <summary class="nox-reveal-summary">I have a secret key</summary>
              <div class="nox-reveal-body space-y-2">
                <p class="nox-auth-note">Anyone with this key can post as you.</p>
                <label for="private-key-input" class="sr-only">Secret key</label>
                <div class="flex flex-col sm:flex-row gap-2">
                  <input id="private-key-input" type="password" autocomplete="off" placeholder="nsec1… or 64-character hex"
                    class="nox-input px-4 py-3 text-sm" />
                  <button id="private-key-login"
                    class="nox-secondary-button py-3 px-5 whitespace-nowrap">
                    Use this key
                  </button>
                </div>
                <p class="nox-auth-note">${storageNote}</p>
              </div>
            </details>
          </div>
        </div>

        <nav class="nox-landing-foot" aria-label="About Oboro">
          <a href="/about">About</a>
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
        </nav>
      </section>
    `;

  const welcomeLoginBtn: HTMLElement | null =
    document.getElementById('welcome-login');
  const welcomeGlobalBtn: HTMLElement | null =
    document.getElementById('welcome-global');
  const privateKeyLoginBtn: HTMLElement | null =
    document.getElementById('private-key-login');
  const privateKeyInput: HTMLInputElement | null = document.getElementById(
    'private-key-input',
  ) as HTMLInputElement;
  const publicKeyInput: HTMLInputElement | null = document.getElementById(
    'public-key-input',
  ) as HTMLInputElement;
  const publicKeyBrowseBtn: HTMLElement | null =
    document.getElementById('public-key-browse');
  const publicKeyError: HTMLElement | null =
    document.getElementById('public-key-error');

  if (welcomeLoginBtn) {
    welcomeLoginBtn.addEventListener('click', async (): Promise<void> => {
      try {
        const nostrWindow: WindowWithNostr = window as WindowWithNostr;
        if (!nostrWindow.nostr) {
          alert(
            'No compatible extension found!\n\nPlease install a browser extension that exposes the nostr signing API, such as:\n- Alby (getalby.com)\n- nos2x\n- Flamingo\n\nThen reload this page.',
          );
          return;
        }

        const pubkeyHex: string = await nostrWindow.nostr.getPublicKey();
        if (!pubkeyHex) {
          alert('Failed to get public key from extension.');
          return;
        }

        options.clearSessionPrivateKey();
        beginSignedInSession(pubkeyHex as PubkeyHex);
        options.updateLogoutButton(options.composeButton);
        window.history.pushState(null, '', '/home');
        options.handleRoute();
      } catch (error: unknown) {
        console.error('Extension login error:', error);
        if (error instanceof Error) {
          alert(`Failed to connect with extension: ${error.message}`);
        } else {
          alert(
            'Failed to connect with extension. Please make sure your extension is unlocked and try again.',
          );
        }
      }
    });
  }

  if (welcomeGlobalBtn) {
    welcomeGlobalBtn.addEventListener('click', (): void => {
      window.history.pushState(null, '', '/global');
      options.handleRoute();
    });
  }

  if (privateKeyLoginBtn) {
    privateKeyLoginBtn.addEventListener('click', (): void => {
      try {
        if (!privateKeyInput) return;
        const rawKey: string = privateKeyInput.value.trim();
        if (!rawKey) {
          alert('Please enter your private key.');
          return;
        }
        // Loading the key records the sign-in itself.
        options.setSessionPrivateKeyFromRaw(rawKey);
        privateKeyInput.value = '';
        options.updateLogoutButton(options.composeButton);
        window.history.pushState(null, '', '/home');
        options.handleRoute();
        // The key now lives in encrypted device storage, which the user cannot
        // read back. Warn before that becomes their only copy.
        showKeyBackupNotice();
      } catch (error: unknown) {
        console.error('Private key login error:', error);
        options.clearSessionPrivateKey();
        if (error instanceof Error) {
          alert(`Failed to use private key: ${error.message}`);
        } else {
          alert('Failed to use private key.');
        }
      }
    });
  }

  if (privateKeyInput) {
    privateKeyInput.addEventListener('keypress', (e: KeyboardEvent): void => {
      if (e.key === 'Enter' && privateKeyLoginBtn) {
        privateKeyLoginBtn.click();
      }
    });
  }

  // A remote signer: the connection can wait on the person approving it in
  // another app, so the button says what is happening rather than freezing.
  const bunkerInput = document.getElementById(
    'bunker-input',
  ) as HTMLInputElement | null;
  const bunkerConnect = document.getElementById(
    'bunker-connect',
  ) as HTMLButtonElement | null;
  const bunkerStatus: HTMLElement | null =
    document.getElementById('bunker-status');
  const showBunkerStatus = (text: string, isError: boolean = false): void => {
    if (!bunkerStatus) return;
    bunkerStatus.hidden = false;
    bunkerStatus.className = isError ? 'nox-auth-error' : 'nox-auth-note';
    bunkerStatus.textContent = text;
  };
  if (bunkerConnect && bunkerInput) {
    bunkerConnect.addEventListener('click', async (): Promise<void> => {
      const address: string = bunkerInput.value.trim();
      if (!address) return;
      bunkerConnect.disabled = true;
      showBunkerStatus('Waiting for your signer…');
      try {
        await connectRemoteSigner(address, (url: string): void => {
          // A popup opened after a network wait is blocked; a link is not.
          if (!bunkerStatus) return;
          bunkerStatus.hidden = false;
          bunkerStatus.className = 'nox-auth-note';
          bunkerStatus.textContent = '';
          const link: HTMLAnchorElement = document.createElement('a');
          link.href = url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.className = 'underline';
          link.textContent = 'Approve in your signer';
          bunkerStatus.append(link, ', then come back here.');
        });
        bunkerInput.value = '';
        options.updateLogoutButton(options.composeButton);
        window.history.pushState(null, '', '/home');
        options.handleRoute();
      } catch (error: unknown) {
        showBunkerStatus(
          error instanceof Error ? error.message : 'Could not connect.',
          true,
        );
      } finally {
        bunkerConnect.disabled = false;
      }
    });
    bunkerInput.addEventListener('keypress', (e: KeyboardEvent): void => {
      if (e.key === 'Enter') bunkerConnect.click();
    });
  }

  // Browsing as a public key: a way to see what the app is before trusting
  // it with a secret. The mistake it guards against is told inline, under
  // the box, rather than in an alert - it is a typo, not an event.
  const showPublicKeyError = (message: string | null): void => {
    if (!publicKeyError) return;
    publicKeyError.textContent = message ?? '';
    publicKeyError.hidden = message === null;
  };

  if (publicKeyBrowseBtn) {
    publicKeyBrowseBtn.addEventListener('click', (): void => {
      if (!publicKeyInput) return;
      try {
        startReadOnlySession(publicKeyInput.value);
        showPublicKeyError(null);
        publicKeyInput.value = '';
        options.updateLogoutButton(options.composeButton);
        window.history.pushState(null, '', '/home');
        options.handleRoute();
      } catch (error: unknown) {
        showPublicKeyError(
          error instanceof InvalidPublicKeyError
            ? error.message
            : 'Could not start browsing with that key.',
        );
      }
    });
  }

  if (publicKeyInput) {
    publicKeyInput.addEventListener('keypress', (e: KeyboardEvent): void => {
      if (e.key === 'Enter' && publicKeyBrowseBtn) {
        publicKeyBrowseBtn.click();
      }
    });
    publicKeyInput.addEventListener('input', (): void =>
      showPublicKeyError(null),
    );
  }
}
