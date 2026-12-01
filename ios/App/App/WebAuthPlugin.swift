import AuthenticationServices
import Capacitor
import UIKit

/// The app's root view controller: Capacitor's bridge, with the app's own plugins registered.
class MainViewController: CAPBridgeViewController {
    /// What the app may rotate to: portrait, except while a stream runs (StreamPlugin).
    static var allowedOrientations: UIInterfaceOrientationMask = .portrait

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        MainViewController.allowedOrientations
    }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WebAuthPlugin())
        bridge?.registerPluginInstance(StreamPlugin())
    }

    /// Pins the web view at scale 1. This is an app shell, not a document: a stray pinch otherwise
    /// leaves the whole UI scaled and panned, with controls off the edge and no way back on a phone
    /// that has no zoom-out affordance. The viewport meta (src/phone/index.html) asks for the same,
    /// but WKWebView doesn't always honour it, so the gesture itself is turned off here too.
    override func viewDidLoad() {
        super.viewDidLoad()
        guard let scrollView = webView?.scrollView else { return }
        scrollView.pinchGestureRecognizer?.isEnabled = false
        scrollView.bouncesZoom = false
        scrollView.minimumZoomScale = 1
        scrollView.maximumZoomScale = 1
    }
}

/// The app's sign-ins (src/phone/nativeSignIn.ts). A closed sheet rejects with the code CANCELLED.
/// - `WebAuth.start({ url, callbackScheme })`: opens the sign-in page in the system's sign-in sheet
///   and resolves with the URL it ends at on `callbackScheme`.
/// - `WebAuth.appleSignIn({ nonce })`: Sign in with Apple, asking for the name; resolves with
///   `{ identityToken, authorizationCode?, givenName?, familyName? }`. `nonce` is the SHA-256 of the app's random value.
@objc(WebAuthPlugin)
public class WebAuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding,
    ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    public let identifier = "WebAuthPlugin"
    public let jsName = "WebAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "appleSignIn", returnType: CAPPluginReturnPromise)
    ]

    /// Held while the sheet is open; the system drops a session nothing holds.
    private var session: ASWebAuthenticationSession?
    /// The open Sign in with Apple request and the call it answers.
    private var appleController: ASAuthorizationController?
    private var appleCall: CAPPluginCall?

    @objc func start(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw),
              let scheme = call.getString("callbackScheme") else {
            call.reject("url and callbackScheme are required")
            return
        }
        DispatchQueue.main.async {
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { [weak self] callback, error in
                self?.session = nil
                if let callback = callback {
                    call.resolve(["url": callback.absoluteString])
                } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                    call.reject("Sign-in was cancelled", "CANCELLED")
                } else {
                    call.reject(error?.localizedDescription ?? "Sign-in failed")
                }
            }
            session.presentationContextProvider = self
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("Sign-in couldn't start")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }

    @objc func appleSignIn(_ call: CAPPluginCall) {
        guard let nonce = call.getString("nonce") else {
            call.reject("nonce is required")
            return
        }
        DispatchQueue.main.async {
            if let pending = self.appleCall {
                pending.reject("Sign-in was cancelled", "CANCELLED")
            }
            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = [.fullName, .email]
            request.nonce = nonce
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.appleController = controller
            self.appleCall = call
            controller.performRequests()
        }
    }

    public func authorizationController(controller: ASAuthorizationController,
                                        didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let call = appleCall else { return }
        appleCall = nil
        appleController = nil
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let data = credential.identityToken,
              let token = String(data: data, encoding: .utf8) else {
            call.reject("Sign-in failed")
            return
        }
        var result: [String: Any] = ["identityToken": token]
        if let code = credential.authorizationCode.flatMap({ String(data: $0, encoding: .utf8) }) {
            result["authorizationCode"] = code
        }
        if let given = credential.fullName?.givenName { result["givenName"] = given }
        if let family = credential.fullName?.familyName { result["familyName"] = family }
        call.resolve(result)
    }

    public func authorizationController(controller: ASAuthorizationController,
                                        didCompleteWithError error: Error) {
        guard let call = appleCall else { return }
        appleCall = nil
        appleController = nil
        if (error as? ASAuthorizationError)?.code == .canceled {
            call.reject("Sign-in was cancelled", "CANCELLED")
        } else {
            call.reject(error.localizedDescription)
        }
    }

    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}
