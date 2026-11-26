/**
 * react-native-webview's exported typing predates React 19's ref types.
 * One cast here keeps every consumer sanely typed.
 */
import type { ComponentType, Ref } from 'react';
import { WebView, type WebViewProps } from 'react-native-webview';

export interface WebViewRefShape {
  injectJavaScript: (js: string) => void;
}

export type TypedWebViewProps = WebViewProps & {
  ref?: Ref<WebViewRefShape>;
};

export const TypedWebView = WebView as unknown as ComponentType<TypedWebViewProps>;
