import AppKit
import WebKit

@main
@MainActor
final class Speakroom: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    private let project = URL(fileURLWithPath:
        Bundle.main.object(forInfoDictionaryKey: "SpeakroomProjectRoot") as? String ?? "/",
        isDirectory: true)
    private let checking = CommandLine.arguments.contains("--self-test")
    private lazy var port = checking ? 18757 : 8756
    private lazy var origin = URL(string: "http://127.0.0.1:\(port)")!
    private var window: NSWindow!
    private var web: WKWebView!
    private let status = NSTextField(labelWithString: "Milo 正在准备练习室…")
    private var server: Process?
    private var leaving = false

    static func main() {
        let app = NSApplication.shared
        let delegate = Speakroom()
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(checking ? .accessory : .regular)
        setUpMenus()
        let visible = NSScreen.main?.visibleFrame ?? .init(x: 0, y: 0, width: 1440, height: 900)
        let rect = NSRect(x: 0, y: 0, width: min(1260, visible.width - 60),
                          height: min(834, visible.height - 66))
        window = NSWindow(contentRect: rect, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Speakroom"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = .white
        window.contentMinSize = NSSize(width: 395, height: 560)
        window.isReleasedWhenClosed = false
        window.center()
        if !checking { window.setFrameAutosaveName("SpeakroomPractice") }

        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "SpeakroomMac"
        config.mediaTypesRequiringUserActionForPlayback = []
        if checking {
            config.websiteDataStore = .nonPersistent()
            config.preferences.inactiveSchedulingPolicy = .none
        }
        web = WKWebView(frame: rect, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isHidden = true
        let root = window.contentView!
        let mark = NSImageView(image: NSApp.applicationIconImage)
        mark.imageScaling = .scaleProportionallyUpOrDown
        status.font = .systemFont(ofSize: 16, weight: .medium)
        status.textColor = .secondaryLabelColor
        for item in [mark, status, web!] as [NSView] {
            item.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(item)
        }
        NSLayoutConstraint.activate([
            mark.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            mark.centerYAnchor.constraint(equalTo: root.centerYAnchor, constant: -25),
            mark.widthAnchor.constraint(equalToConstant: 112), mark.heightAnchor.constraint(equalToConstant: 112),
            status.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            status.topAnchor.constraint(equalTo: mark.bottomAnchor, constant: 21),
            web.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            web.topAnchor.constraint(equalTo: root.topAnchor),
            web.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: root.bottomAnchor)
        ])
        if checking {
            window.ignoresMouseEvents = true
            window.orderBack(nil)
        } else {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }
        Task { await start() }
    }

    private func setUpMenus() {
        let bar = NSMenu()
        let app = NSMenu(title: "Speakroom")
        bar.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = app
        let preferences = app.addItem(withTitle: "练习设置…", action: #selector(showSettings), keyEquivalent: ",")
        preferences.target = self
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏 Speakroom", action: #selector(NSApp.hide(_:)), keyEquivalent: "h")
        app.addItem(.separator())
        app.addItem(withTitle: "退出 Speakroom", action: #selector(NSApp.terminate(_:)), keyEquivalent: "q")
        let edit = NSMenu(title: "编辑")
        bar.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = edit
        edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let windowMenu = NSMenu(title: "窗口")
        bar.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = windowMenu
        windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.mainMenu = bar
    }

    @objc private func showSettings() {
        guard !web.isHidden else { return }
        web.evaluateJavaScript("if (!document.querySelector('dialog[open]')) document.querySelector('.config')?.click()")
    }

    private func health() async -> [String: String]? {
        var request = URLRequest(url: origin.appendingPathComponent("api/health"))
        request.timeoutInterval = 1
        request.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, _) = try? await URLSession.shared.data(for: request),
              let value = try? JSONDecoder().decode([String: String].self, from: data),
              value["app"] == "speakroom" else { return nil }
        return value
    }

    private func start() async {
        if await health() == nil {
            let launcher = project.appendingPathComponent("启动口语练习.command")
            guard FileManager.default.isExecutableFile(atPath: launcher.path) else {
                return fail("未找到项目启动脚本。如果移动了项目，请重新运行 macos/Build.command。")
            }
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/bin/zsh")
            task.currentDirectoryURL = project
            task.arguments = [launcher.path, "--no-open"]
            var env = ProcessInfo.processInfo.environment
            env["SPEAKROOM_PORT"] = String(port)
            env.removeValue(forKey: "SPEAKROOM_OPEN")
            env["SPEAKROOM_TEST"] = checking ? "1" : "0"
            task.environment = env
            let log = project.appendingPathComponent(".run/mac.log")
            try? FileManager.default.createDirectory(at: log.deletingLastPathComponent(),
                                                      withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: log.path, contents: nil)
            if let output = try? FileHandle(forWritingTo: log) {
                task.standardOutput = output
                task.standardError = output
            }
            do { try task.run(); server = task }
            catch { return fail("启动本机服务失败。\n\(error.localizedDescription)") }
        }
        for attempt in 0..<7200 {
            if leaving { return }
            if let value = await health() {
                if value.values.contains("error") {
                    return fail("本地模型未能载入，请查看项目内的 .run/mac.log。")
                }
                if !checking || !value.values.contains("loading") {
                    web.load(URLRequest(url: origin, cachePolicy: .reloadIgnoringLocalCacheData))
                    return
                }
            }
            if let server, !server.isRunning {
                return fail("本机服务意外退出。可在项目目录双击「启动口语练习.command」查看详细原因。")
            }
            if attempt == 60 { status.stringValue = "正在准备本地模型，首次安装可能需要几分钟…" }
            try? await Task.sleep(for: .milliseconds(250))
        }
        fail("等待本地服务超时，请查看项目内的 .run/mac.log。")
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, url.scheme == "http", url.host == "127.0.0.1", url.path.isEmpty || url.path == "/",
              url.port == port else { return .cancel }
        return .allow
    }

    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        guard !checking, type == .microphone, frame.isMainFrame, origin.protocol == "http",
              origin.host == "127.0.0.1", origin.port == port else { return .deny }
        return .prompt
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        web.isHidden = false
        window.makeFirstResponder(web)
        if checking { Task { await selfTest() } }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        if !leaving { fail(error.localizedDescription) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if !leaving { webView.reload() }
    }

    private func selfTest() async {
        do {
            let path = project.appendingPathComponent("tests/native-smoke.js")
            let script = try String(contentsOf: path, encoding: .utf8)
            Task {
                try? await Task.sleep(for: .seconds(55))
                if !self.leaving { self.fail("WebKit check timed out") }
            }
            _ = try await web.callAsyncJavaScript("""
                await document.fonts.ready;
                await document.querySelector('.milo').decode();
                await new Promise(resolve => setTimeout(resolve, 250));
                return document.title;
                """, arguments: [:], in: nil, contentWorld: .page)
            let snapshot = try await web.takeSnapshot(configuration: nil)
            if let data = snapshot.tiffRepresentation,
               let bitmap = NSBitmapImageRep(data: data),
               let png = bitmap.representation(using: .png, properties: [:]) {
                try png.write(to: project.appendingPathComponent(".run/native.png"))
            }
            let value = try await web.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page)
            print("WebKit checks passed:", value ?? "")
            NSApp.terminate(nil)
        } catch {
            fail("WebKit check failed: \(error)")
        }
    }

    private func fail(_ message: String) {
        if checking {
            print(message)
            shutdown()
            exit(1)
        }
        let alert = NSAlert()
        alert.messageText = "暂时无法打开练习室"
        alert.informativeText = message
        alert.addButton(withTitle: "退出")
        alert.runModal()
        NSApp.terminate(nil)
    }

    private func shutdown() {
        leaving = true
        if let server, server.isRunning { server.terminate() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { shutdown() }
}
