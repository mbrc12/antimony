/**
 * SVG → PNG rasterizer backed by one hidden WebView.
 *
 * `react-native-webview` ships in Expo Go, and WebKit's `<img>` + `<canvas>` is
 * the only full SVG engine available there. Requests are serialized by the
 * caller; each draws its source into a canvas and posts the PNG data URL back.
 *
 * Lifecycle: `ready()` is false until the hidden page reports that its script
 * is installed, every request has a timeout, and a failed or cancelled request
 * rejects instead of hanging a book load.
 */
import * as React from 'react';
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import { base64ToBytes } from './base64';

export interface RasterRequest {
  /** data URL of the source SVG */
  dataUrl: string;
  width: number;
  height: number;
}

export interface RasterHandle {
  /** Renders one SVG and resolves with PNG bytes. */
  rasterize: (request: RasterRequest, timeoutMs?: number) => Promise<Uint8Array>;
  /** Rejects outstanding work and rejects future requests. */
  cancel: () => void;
  ready: () => boolean;
}

interface Pending {
  id: number;
  resolve: (bytes: Uint8Array) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const HTML = `<!DOCTYPE html><html><head><meta charset="utf-8">
<script>
  window.__ready = false;
  window.__buffer = '';
  // SVG sources are megabytes; iOS drops huge injected scripts, so the data
  // URL arrives in small chunks and is assembled here.
  window.__push = function (chunk) { window.__buffer += chunk; };
  window.__rasterize = function (id, width, height) {
    var dataUrl = window.__buffer;
    window.__buffer = '';
    var done = function (message) { window.ReactNativeWebView.postMessage(JSON.stringify(message)); };
    var image = new Image();
    image.onload = function () {
      try {
        var canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        var context = canvas.getContext('2d');
        context.drawImage(image, 0, 0, width, height);
        done({ id: id, dataUrl: canvas.toDataURL('image/png') });
      } catch (error) { done({ id: id, error: 'canvas: ' + String(error) }); }
    };
    image.onerror = function () { done({ id: id, error: 'svg failed to load' }); };
    image.src = dataUrl;
  };
  window.__ready = true;
  window.ReactNativeWebView.postMessage(JSON.stringify({ ready: true }));
</script></head><body></body></html>`;

const TypedWebView = WebView as unknown as React.ComponentType<
  WebViewProps & { ref?: React.Ref<{ injectJavaScript: (script: string) => void }> }
>;

export const SvgRasterizer = React.forwardRef<RasterHandle, { onReady?: () => void }>(
  function SvgRasterizer({ onReady }, ref) {
    const webRef = React.useRef<{ injectJavaScript: (script: string) => void } | null>(null);
    const readyRef = React.useRef(false);
    const pendingRef = React.useRef<Pending | null>(null);
    const sequenceRef = React.useRef(0);
    const disposedRef = React.useRef(false);

    const settle = (error: Error | null, bytes?: Uint8Array) => {
      const pending = pendingRef.current;
      if (!pending) return;
      pendingRef.current = null;
      clearTimeout(pending.timer);
      if (error) pending.reject(error);
      else pending.resolve(bytes!);
    };

    React.useImperativeHandle(ref, () => ({
      ready: () => readyRef.current && !disposedRef.current,
      cancel() {
        disposedRef.current = true;
        settle(new Error('SVG rendering was cancelled.'));
      },
      rasterize(request, timeoutMs = 15_000) {
        if (disposedRef.current) return Promise.reject(new Error('SVG renderer is closed.'));
        if (!readyRef.current) return Promise.reject(new Error('SVG renderer is not ready.'));
        if (pendingRef.current) return Promise.reject(new Error('SVG renderer is busy.'));
        return new Promise<Uint8Array>((resolve, reject) => {
          const id = ++sequenceRef.current;
          const timer = setTimeout(() => settle(new Error('SVG rendering timed out.')), timeoutMs);
          pendingRef.current = { id, resolve, reject, timer };
          const target = webRef.current;
          if (!target) {
            settle(new Error('The illustration renderer is unavailable.'));
            return;
          }
          const chunkSize = 48_000;
          for (let offset = 0; offset < request.dataUrl.length; offset += chunkSize) {
            target.injectJavaScript(
              `window.__push(${JSON.stringify(request.dataUrl.slice(offset, offset + chunkSize))}); true;`,
            );
          }
          target.injectJavaScript(
            `window.__rasterize(${id}, ${Math.round(request.width)}, ${Math.round(request.height)}); true;`,
          );
        });
      },
    }), []);

    const source = React.useMemo(() => ({ html: HTML }), []);

    return (
      <TypedWebView
        ref={webRef}
        source={source}
        originWhitelist={['*']}
        javaScriptEnabled
        style={{ width: 1, height: 1, opacity: 0 }}
        // A tiny page can finish loading before React attaches onMessage, so
        // probe once after each load instead of trusting a single message.
        onLoadEnd={() => {
          webRef.current?.injectJavaScript(
            'window.ReactNativeWebView.postMessage(JSON.stringify({ probe: true, ready: window.__ready === true })); true;',
          );
        }}
        onError={() => {
          settle(new Error('The illustration renderer failed to load.'));
        }}
        onMessage={(event: WebViewMessageEvent) => {
          let message: { ready?: boolean; probe?: boolean; id?: number; dataUrl?: string; error?: string };
          try {
            message = JSON.parse(event.nativeEvent.data);
          } catch {
            return;
          }
          if (message.probe && !message.ready) return;
          if (message.ready) {
            readyRef.current = true;
            onReady?.();
            return;
          }
          const pending = pendingRef.current;
          if (!pending || message.id !== pending.id) return;
          if (message.error || !message.dataUrl) {
            settle(new Error(message.error ?? 'SVG rendering returned nothing.'));
            return;
          }
          const marker = message.dataUrl.indexOf(',');
          if (marker === -1) {
            settle(new Error('SVG rendering returned an invalid image.'));
            return;
          }
          try {
            settle(null, base64ToBytes(message.dataUrl.slice(marker + 1)));
          } catch (error) {
            settle(error instanceof Error ? error : new Error(String(error)));
          }
        }}
      />
    );
  },
);
