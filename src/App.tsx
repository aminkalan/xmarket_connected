import { resolveWsUrl, triggerServerRefresh } from './client/liveBridge.ts';

declare global {
  interface Window {
    ALX_CLIENT_BRIDGE?: {
      resolveWsUrl: typeof resolveWsUrl;
      triggerServerRefresh: typeof triggerServerRefresh;
    };
  }
}

export default function App() {
  if (typeof window !== 'undefined') {
    window.ALX_CLIENT_BRIDGE = {
      resolveWsUrl,
      triggerServerRefresh,
    };
  }
  return null;
}
