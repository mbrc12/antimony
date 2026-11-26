/**
 * SVG → PNG rasterizer backed by a hidden WebView.
 *
 * `react-native-webview` is bundled in Expo Go, and WebKit's `<img>` +
 * `<canvas>` is the only full SVG engine available there. One request at a
 * time (serialized by the caller); each request draws the source into a
 * canvas of the requested size and posts the PNG data-URL back.
 */
import { forwardRef, useImperativeHandle, useMemo, useRef, type ComponentType, type Ref } from 'react';
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import { base64ToBytes } from './base64';

export interface RasterRequest {
  /** data URL of the source image (svg+xml or raster) */
  dataUrl: string;
  /** canvas size = final PNG size */
  width: number;
  height: number;
}

export interface RasterHandle {
  rasterize: (req: RasterRequest) => Promise<Uint8Array>;
  /** true once the WebView has loaded and can accept requests */
  ready: () => boolean;
}

interface Pending {
  resolve: (bytes: Uint8Array) => void;
  reject: (err: Error) => void;
  id: number;
}

const HTML = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0">
<script>
  window.__rasterize = function (payloadJson) {
    var p;
    try { p = JSON.parse(payloadJson); } catch (e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ id: 0, error: 'payload parse: ' + String(e) }));
      return;
    }
    try {
      var img = new Image();
      img.onload = function () {
        try {
          var c = document.createElement('canvas');
          c.width = p.width; c.height = p.height;
          var ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, p.width, p.height);
          window.ReactNativeWebView.postMessage(JSON.stringify({ id: p.id, dataUrl: c.toDataURL('image/png') }));
        } catch (e) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ id: p.id, error: 'canvas: ' + String(e) }));
        }
      };
      img.onerror = function () {
        window.ReactNativeWebView.postMessage(JSON.stringify({ id: p.id, error: 'image load failed' }));
      };
      img.src = p.dataUrl;
    } catch (e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ id: p.id, error: String(e) }));
    }
  };
</script>
</body></html>`;

interface WebViewRefShape {
  injectJavaScript: (js: string) => void;
}

// react-native-webview 14.0.1's typing predates React 19's ref types; one cast
// at this boundary keeps every caller sanely typed.
const TypedWebView = WebView as unknown as ComponentType<
  WebViewProps & { ref?: Ref<WebViewRefShape> }
>;

export const SvgRasterizer = forwardRef<RasterHandle, object>(
  function SvgRasterizer(_props, ref) {
    const pendingRef = useRef<Pending | null>(null);
    const nextIdRef = useRef(1);
    const webRef = useRef<WebViewRefShape | null>(null);
    const readyRef = useRef(false);
    const decodeB64 = (b64: string): Uint8Array => base64ToBytes(b64);

    useImperativeHandle(ref, () => ({
      ready: () => readyRef.current,
      rasterize: (req: RasterRequest): Promise<Uint8Array> => {
        if (!readyRef.current) return Promise.reject(new Error('rasterizer not ready'));
        if (pendingRef.current) return Promise.reject(new Error('rasterizer busy'));
        return new Promise<Uint8Array>((resolve, reject) => {
          const id = nextIdRef.current++;
          pendingRef.current = { resolve, reject, id };
          const payload = JSON.stringify({ id, dataUrl: req.dataUrl, width: req.width, height: req.height });
          // payload is a JSON string, embedded in a JSON string literal
          webRef.current?.injectJavaScript(`window.__rasterize(${JSON.stringify(payload)}); true;`);
        });
      },
    }));

    const source = useMemo(() => ({ html: HTML }), []);

    return (
      <TypedWebView
        ref={webRef}
        source={source}
        originWhitelist={['*']}
        javaScriptEnabled
        style={{ width: 1, height: 1, opacity: 0 }}
        onLoadEnd={() => {
          readyRef.current = true;
        }}
        onMessage={(event: WebViewMessageEvent) => {
          let msg: { id: number; dataUrl?: string; error?: string };
          try {
            msg = JSON.parse(event.nativeEvent.data);
          } catch {
            return; // not ours
          }
          const pending = pendingRef.current;
          if (!pending || msg.id !== pending.id) return;
          pendingRef.current = null;
          if (msg.error || !msg.dataUrl) {
            pending.reject(new Error(msg.error ?? 'rasterize returned nothing'));
            return;
          }
          const b64 = msg.dataUrl.slice(msg.dataUrl.indexOf(',') + 1);
          try {
            pending.resolve(decodeB64(b64));
          } catch (e) {
            pending.reject(e instanceof Error ? e : new Error(String(e)));
          }
        }}
      />
    );
  },
);
