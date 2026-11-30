import AppKit
import Foundation
import WebKit

final class Reporter: NSObject, WKScriptMessageHandler {
  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let report = message.body as? String else { fputs("No WebKit report\n", stderr); exit(2) }
    print(report)
    exit(0)
  }
}

final class Runner: NSObject, WKNavigationDelegate {
  let view: WKWebView
  let window: NSWindow
  let reporter: Reporter

  init(height: CGFloat) {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    let receiver = Reporter()
    configuration.userContentController.add(receiver, name: "done")
    reporter = receiver
    view = WKWebView(frame: CGRect(x: 0, y: 0, width: 377, height: height), configuration: configuration)
    window = NSWindow(contentRect: CGRect(x: -10000, y: -10000, width: 377, height: height),
      styleMask: .borderless, backing: .buffered, defer: false)
    super.init()
    window.contentView = view
    window.orderFrontRegardless()
    view.navigationDelegate = self
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    let script = #"""
    (() => {
      const reader = window.__reader, messages = window.ReactNativeWebView.messages;
      const visible = () => [...document.querySelectorAll('[data-chapter]')]
        .filter(section => getComputedStyle(section).display !== 'none').map(section => +section.dataset.chapter);
      const prepare = (mode, revision, chapter) => reader.prepareLayout({
        layoutRevision:revision, navigationRevision:0,
        flow:{readingMode:mode,pageDirection:'horizontal',pageTransition:'instant'},
        vars:{}, font:{faces:'',stack:'serif'}, windowChapter:chapter,
      });
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const touch = (type, x, y = 150) => {
        const point = {identifier:1,clientX:x,clientY:y};
        const event = new Event(type, {bubbles:true,cancelable:true});
        Object.defineProperties(event, {
          touches:{value:type === 'touchend' ? [] : [point]},
          changedTouches:{value:[point]},
        });
        document.dispatchEvent(event);
        return event.defaultPrevented;
      };
      (async () => {
        prepare('paginated', 1, 1);
        await wait(300);
        const initial = {visible:visible(), hidden3:getComputedStyle(document.querySelector('[data-chapter="3"]')).display === 'none'};
        const pageMap = messages.filter(message => message.type === 'pages').at(-1);
        const targetPage = pageMap?.chapterFirstPage?.[2];
        if (!targetPage || targetPage <= 1) throw new Error('Missing chapter 2 start');
        reader.showPage(targetPage - 1, 0);
        const settledAt = messages.length;
        window.captureChapter = 2;
        touch('touchstart', 300);
        touch('touchend', 40);
        await wait(100);
        const waited = !messages.slice(settledAt).some(message => message.type === 'pageTurn');
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"></svg>';
        await reader.setImages([{path:'delayed.svg', dataUrl:'data:image/svg+xml,' + encodeURIComponent(svg)}]);
        await wait(150);
        const events = messages.slice(settledAt);
        const turn = events.findIndex(message => message.type === 'pageTurn' && message.phase === 'settled');
        const win = events.findIndex(message => message.type === 'pageWindow');
        const left = document.querySelector('[data-chapter="2"]').getBoundingClientRect().left;
        const forward = {
          visible:visible(), waited, pageWindowAfterSettled:turn >= 0 && win > turn,
          pageWindow:events[win], sameSectionPosition:Math.abs(left - window.settledLeft) < 1,
          beforeLines:window.beforeLines, afterLines:window.afterLines,
        };
        const backwardAt = messages.length;
        window.captureChapter = 1;
        touch('touchstart', 40);
        touch('touchend', 300);
        await wait(150);
        const backwardEvents = messages.slice(backwardAt);
        const backwardTurn = backwardEvents.findIndex(message => message.type === 'pageTurn' && message.phase === 'settled');
        const backwardWindow = backwardEvents.findIndex(message => message.type === 'pageWindow');
        const backward = {
          visible:visible(), pageWindowAfterSettled:backwardTurn >= 0 && backwardWindow > backwardTurn,
          pageWindow:backwardEvents[backwardWindow], beforeLines:window.beforeLines, afterLines:window.afterLines,
          beforeStats:window.beforeStats, afterStats:window.afterStats,
        };
        prepare('paginated', 2, 0);
        await wait(300);
        const tocMap = messages.filter(message => message.type === 'pages').at(-1);
        const tocPage = tocMap.chapters.lastIndexOf(1) + 1;
        const tocStart = messages.length;
        reader.showPage(tocPage, 0, 1, 0);
        await wait(150);
        const toc = {visible:visible(), rebased:messages.slice(tocStart).some(message => message.type === 'pageWindow')};
        prepare('paginated', 3, 3);
        await wait(300);
        const remote = {visible:visible()};
        prepare('continuous', 4, 2);
        await wait(300);
        const scroller = document.scrollingElement;
        reader.showScroll(scroller.scrollHeight - scroller.clientHeight, 0);
        const gap = parseFloat(getComputedStyle(document.body).paddingBottom);
        const boundaryAt = messages.length;
        let touchClock = performance.now();
        Object.defineProperty(performance, 'now', { configurable:true, value:() => touchClock });
        touch('touchstart', 100, 250);
        for (let step = 1; step <= 41; step++) {
          touchClock += 10;
          touch('touchmove', 100, 250 - step * 2);
        }
        const chargedBeforeReversal = !document.querySelector('#reader-boundary-progress').hidden;
        touchClock += 10;
        touch('touchmove', 100, 169);
        const hiddenAfterReversal = document.querySelector('#reader-boundary-progress').hidden;
        touch('touchend', 100, 169);
        const navigatedAfterReversal = messages.slice(boundaryAt).some(message => message.type === 'chapterBoundary');
        touch('touchstart', 100, 250);
        for (let step = 1; step <= 29; step++) {
          touchClock += 5;
          touch('touchmove', 100, 250 - step * 2);
        }
        const indicator = document.querySelector('#reader-boundary-progress');
        const beforeReveal = {
          hidden:indicator.hidden,
          overlayDisplay:getComputedStyle(indicator).display,
        };
        for (let step = 30; step <= 32; step++) {
          touchClock += 5;
          touch('touchmove', 100, 250 - step * 2);
        }
        const indicatorRect = indicator.querySelector('svg').getBoundingClientRect();
        const backdropRect = indicator.querySelector('.boundary-backdrop').getBoundingClientRect();
        const progress = {
          hidden:indicator.hidden, dashOffset:indicator.querySelector('.boundary-arc').style.strokeDashoffset,
          rect:{left:indicatorRect.left, top:indicatorRect.top, width:indicatorRect.width, height:indicatorRect.height},
          backdrop:{left:backdropRect.left, top:backdropRect.top, width:backdropRect.width, height:backdropRect.height},
          viewport:{width:innerWidth, height:innerHeight}, beforeReveal,
        };
        for (let step = 33; step <= 82; step++) {
          touchClock += 5;
          touch('touchmove', 100, 250 - step * 2);
        }
        const fullProgress = {
          hidden:indicator.hidden, dashOffset:indicator.querySelector('.boundary-arc').style.strokeDashoffset,
        };
        const completedBeforeRelease = messages.slice(boundaryAt).some(message => message.type === 'chapterBoundary');
        const continuousVisible = visible();
        touch('touchend', 100, 86);
        const boundary = messages.slice(boundaryAt).find(message => message.type === 'chapterBoundary');
        delete performance.now;
        prepare('continuous', 5, 3);
        reader.showScroll(100, 0);
        const placedTop = scroller.scrollTop;
        const normalOverflow = getComputedStyle(document.documentElement).overflowY;
        scroller.scrollTop = placedTop + 20;
        window.dispatchEvent(new Event('scroll'));
        const ordinaryScrollTop = scroller.scrollTop;
        window.webkit.messageHandlers.done.postMessage(JSON.stringify({initial, forward, backward, toc, remote, continuous:{visible:continuousVisible, boundary, completedBeforeRelease, progress, fullProgress, gap, placedTop, normalOverflow, ordinaryScrollTop, chargedBeforeReversal, hiddenAfterReversal, navigatedAfterReversal}}));
      })().catch(error => { window.webkit.messageHandlers.done.postMessage(JSON.stringify({error:String(error)})); });
      return true;
    })()
    """#
    webView.evaluateJavaScript(script) { _, error in
      if let error { fputs("WKWebView fixture failed: \(error)\n", stderr); exit(2) }
    }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let height = CommandLine.arguments.count > 2 ? Double(CommandLine.arguments[2]) ?? 300 : 300
let runner = Runner(height: CGFloat(height))
let html = try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
runner.view.loadHTMLString(html, baseURL: URL(fileURLWithPath: "/tmp"))
DispatchQueue.main.asyncAfter(deadline: .now() + 30) { fputs("Timed out loading WKWebView fixture\n", stderr); exit(3) }
app.run()
