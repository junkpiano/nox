/**
 * Where donations for Oboro go.
 *
 * Served from our own domain rather than the wallet provider's, so the wallet
 * behind it can be swapped without reprinting the address everywhere it has
 * already been published — including a shipped Android build.
 */

import { escapeHtml } from '../../common/escape-html.js';
import { isNativeRuntime } from '../../common/native-http.js';
import {
  nipLabel,
  nipUrl,
  SUPPORTED_NIPS,
  type SupportedNip,
  ZAP_ADDRESS,
} from '../../common/supported-nips.js';
import type { SetActiveNavFn } from '../../common/types.js';

/** The list the phone's About page draws from too. */
function renderNipList(): string {
  return SUPPORTED_NIPS.map(
    (entry: SupportedNip): string =>
      `<li><a href="${nipUrl(entry.nip)}" target="_blank" rel="noopener noreferrer" class="font-semibold text-sky-900 underline">${nipLabel(entry.nip)}</a>: ${entry.title}${entry.note ? ` <span class="text-xs text-sky-700">(${entry.note})</span>` : ''}</li>`,
  ).join('\n          ');
}

interface AboutPageOptions {
  closeAllWebSockets: () => void;
  stopBackgroundFetch: () => void;
  clearNotification: () => void;
  setActiveNav: SetActiveNavFn;
  output: HTMLElement | null;
  profileSection: HTMLElement | null;
}

export function loadAboutPage(options: AboutPageOptions): void {
  options.closeAllWebSockets();
  options.stopBackgroundFetch();
  options.clearNotification();

  const homeButton: HTMLElement | null = document.getElementById('nav-home');
  const globalButton: HTMLElement | null =
    document.getElementById('nav-global');
  const relaysButton: HTMLElement | null =
    document.getElementById('nav-relays');
  const profileLink: HTMLElement | null =
    document.getElementById('nav-profile');
  const settingsButton: HTMLElement | null =
    document.getElementById('nav-settings');
  const aboutButton: HTMLElement | null = document.getElementById('nav-about');
  options.setActiveNav(
    homeButton,
    globalButton,
    relaysButton,
    profileLink,
    settingsButton,
    null,
  );
  if (aboutButton) {
    aboutButton.classList.remove('text-gray-700');
    aboutButton.classList.add('bg-indigo-100', 'text-indigo-700');
  }

  const postsHeader: HTMLElement | null =
    document.getElementById('posts-header');
  if (postsHeader) {
    postsHeader.textContent = 'About Oboro';
    postsHeader.style.display = '';
  }

  if (options.profileSection) {
    options.profileSection.innerHTML = '';
    options.profileSection.className = '';
  }

  if (!options.output) {
    return;
  }

  // The website's address: inside the desktop app this page's own origin is
  // an app-internal one that no browser can open.
  const shareBase: string = `${
    isNativeRuntime() ? 'https://nox.garden' : window.location.origin
  }/post`;
  const bookmarklet: string = `javascript:(()=>{window.open('${shareBase}?content='+encodeURIComponent(document.title+' '+location.href))})()`;

  options.output.innerHTML = `
    <article class="space-y-6 text-sm text-gray-700 leading-relaxed">
      <section class="bg-white border border-gray-200 rounded-lg p-5">
        <h3 class="text-lg font-bold text-gray-900 mb-2">How Oboro works</h3>
        <p>
          Oboro talks to your relays directly. There is no server in the middle and
          no account, and your key stays on your device. What you see comes from
          the relays you chose.
        </p>
      </section>

      <section class="bg-sky-50 border border-sky-200 rounded-lg p-5">
        <h3 class="text-base font-bold text-sky-900 mb-3">Supported NIPs</h3>
        <ul class="space-y-2 list-disc list-inside">
          ${renderNipList()}
        </ul>
      </section>

	      <section class="bg-white border border-gray-200 rounded-lg p-5">
	        <h3 class="text-base font-bold text-gray-900 mb-2">Privacy and Terms</h3>
	        <p class="mb-3">
	          Oboro has no server and no account. Your key stays on your device, and the
	          developer never receives your data.
	        </p>
	        <ul class="space-y-2 list-disc list-inside">
	          <li><a href="/privacy" class="text-blue-600 underline">Privacy Policy</a></li>
	          <li><a href="/terms" class="text-blue-600 underline">Terms of Use</a></li>
	        </ul>
	        <p class="mt-3 text-xs text-gray-600">
	          Content comes from the Nostr network and is not moderated by Oboro. Mute and
	          report controls are available on every post and profile.
	        </p>
	      </section>
	
	      <section class="bg-white border border-gray-200 rounded-lg p-5">
	        <h3 class="text-base font-bold text-gray-900 mb-2">Share to Oboro</h3>
	        <p>Drag this to your bookmarks bar. On any page, click it to start a post with the page's title and link.</p>
	        <p class="mt-3">
	          <a id="share-bookmarklet" class="nox-bookmarklet" href="${escapeHtml(bookmarklet)}" title="Drag me to your bookmarks bar">Share to Oboro</a>
	        </p>
	        <p class="mt-3 text-xs text-gray-600">
	          For extensions and apps: <code class="font-mono">${escapeHtml(shareBase)}?content=&lt;URL-encoded text&gt;</code>
	        </p>
	      </section>

	      <section class="bg-emerald-50 border border-emerald-200 rounded-lg p-5">
	        <h3 class="text-base font-bold text-emerald-900 mb-2">Donate / Zap</h3>
	        <p>
	          If you find Oboro useful, you can support development via Lightning Address:
	        </p>
	        <div class="mt-3 flex items-center gap-2 flex-wrap">
	          <code class="px-2 py-1 bg-white border border-emerald-200 rounded font-mono text-emerald-900 text-xs">
	            ${ZAP_ADDRESS}
	          </code>
	          <button id="copy-zap-address" type="button" class="inline-flex items-center justify-center p-1 rounded text-emerald-700 hover:text-emerald-900 hover:bg-emerald-100/60" aria-label="Copy Lightning Address" title="Copy">
	            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4 block" aria-hidden="true">
	              <path stroke-linecap="round" stroke-linejoin="round" d="M9 5h9a2 2 0 012 2v11a2 2 0 01-2 2H9a2 2 0 01-2-2V7a2 2 0 012-2z" />
	              <path stroke-linecap="round" stroke-linejoin="round" d="M7 19H6a2 2 0 01-2-2V6a2 2 0 012-2h11" />
	            </svg>
	          </button>
	          <span id="copy-zap-status" class="text-xs text-emerald-800"></span>
	        </div>
	      </section>
	    </article>
	  `;

  // A bookmarklet runs on other pages; clicked here it would share this one.
  options.output
    .querySelector('#share-bookmarklet')
    ?.addEventListener('click', (event: Event): void => event.preventDefault());

  const copyZapButton: HTMLButtonElement | null = options.output.querySelector(
    '#copy-zap-address',
  ) as HTMLButtonElement | null;
  const copyZapStatus: HTMLElement | null =
    options.output.querySelector('#copy-zap-status');
  const zapAddress: string = ZAP_ADDRESS;

  if (copyZapButton) {
    copyZapButton.addEventListener('click', async (): Promise<void> => {
      if (copyZapStatus) {
        copyZapStatus.textContent = '';
      }
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(zapAddress);
        } else {
          const temp: HTMLTextAreaElement = document.createElement('textarea');
          temp.value = zapAddress;
          temp.setAttribute('readonly', 'true');
          temp.style.position = 'fixed';
          temp.style.left = '-9999px';
          document.body.appendChild(temp);
          temp.select();
          document.execCommand('copy');
          document.body.removeChild(temp);
        }
        if (copyZapStatus) {
          copyZapStatus.textContent = 'Copied';
          window.setTimeout((): void => {
            if (copyZapStatus) {
              copyZapStatus.textContent = '';
            }
          }, 1500);
        }
      } catch (error) {
        console.error('Failed to copy zap address:', error);
        if (copyZapStatus) {
          copyZapStatus.textContent = 'Copy failed';
        }
      }
    });
  }
}
