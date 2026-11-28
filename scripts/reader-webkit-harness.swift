import AppKit
import Foundation
import WebKit

final class Runner: NSObject, WKNavigationDelegate {
  let view: WKWebView
  let window: NSWindow

  override init() {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    view = WKWebView(frame: CGRect(x: 0, y: 0, width: 377, height: 300), configuration: configuration)
    window = NSWindow(contentRect: CGRect(x: -10000, y: -10000, width: 377, height: 300),
      styleMask: .borderless, backing: .buffered, defer: false)
    super.init()
    window.contentView = view
    window.orderFrontRegardless()
    view.navigationDelegate = self
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    let script = #"""
    (() => {
      const out = {
        innerHeight,
        contentHeight: document.getElementById('reader-scroll').getBoundingClientRect().height,
      };
      const messages = window.ReactNativeWebView.messages;
      const textOffset = 201;
      document.body.style.paddingTop = '12px';
      window.scrollTo(0, 1880);
      window.__reader.resolveOffset(textOffset, 1, 0, 'center');
      out.textFirst = messages.filter(x => x.type === 'offsetScroll').at(-1).top;
      window.scrollTo(0, out.textFirst);
      window.__reader.resolveOffset(textOffset, 1, 0, 'center');
      out.textRepeat = messages.filter(x => x.type === 'offsetScroll').at(-1).top;
      document.body.style.paddingTop = '24px';
      document.body.getBoundingClientRect();
      window.__reader.resolveOffset(textOffset, 1, 0, 'center');
      out.textPadding = messages.filter(x => x.type === 'offsetScroll').at(-1).top;
      window.scrollTo(0, out.textPadding);
      window.__reader.resolveOffset(textOffset, 1, 0, 'center');
      out.textPaddingRepeat = messages.filter(x => x.type === 'offsetScroll').at(-1).top;

      const imageLocation = {
        kind: 'image', chapterIndex: 1,
        image: { kind: 'id', id: 'image' }, imagePosition: 0.25,
      };
      window.scrollTo(0, 1880);
      window.__reader.resolveImage(imageLocation, 0);
      out.imageFirst = messages.filter(x => x.type === 'imageScroll').at(-1).top;
      window.scrollTo(0, out.imageFirst);
      window.__reader.resolveImage(imageLocation, 0);
      out.imageRepeat = messages.filter(x => x.type === 'imageScroll').at(-1).top;
      document.body.style.paddingTop = '36px';
      document.body.getBoundingClientRect();
      window.__reader.resolveImage(imageLocation, 0);
      out.imagePadding = messages.filter(x => x.type === 'imageScroll').at(-1).top;
      window.scrollTo(0, out.imagePadding);
      window.__reader.resolveImage(imageLocation, 0);
      out.imagePaddingRepeat = messages.filter(x => x.type === 'imageScroll').at(-1).top;

      window.__reader.showScroll(1880, 0);
      window.audit = out;
      return out;
    })()
    """#
    webView.evaluateJavaScript(script) { result, error in
      if let error {
        fputs("WKWebView fixture failed: \(error)\n", stderr)
        exit(2)
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
        webView.evaluateJavaScript("JSON.stringify({restore:window.audit,location:window.ReactNativeWebView.messages.filter(x=>x.type==='location').at(-1)})") { report, reportError in
          if let reportError {
            fputs("WKWebView report failed: \(reportError)\n", stderr)
            exit(2)
          }
          print(report ?? result ?? "null")
          exit(0)
        }
      }
    }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let runner = Runner()
let htmlPath = CommandLine.arguments[1]
let html = try String(contentsOfFile: htmlPath, encoding: .utf8)
runner.view.loadHTMLString(html, baseURL: URL(fileURLWithPath: "/tmp"))
DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
  fputs("Timed out loading WKWebView fixture\n", stderr)
  exit(3)
}
app.run()
