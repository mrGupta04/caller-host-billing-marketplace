import Flutter
import UIKit
import CallKit

private class O8MCallKitManager: NSObject, CXProviderDelegate {
  private let provider: CXProvider
  private let callController = CXCallController()
  private var callMap: [String: UUID] = [:]

  override init() {
    let configuration = CXProviderConfiguration(localizedName: "o8m Marketplace")
    configuration.supportsVideo = true
    configuration.includesCallsInRecents = true
    configuration.maximumCallsPerCallGroup = 1
    configuration.supportedHandleTypes = [.generic]
    provider = CXProvider(configuration: configuration)
    super.init()
    provider.setDelegate(self, queue: nil)
  }

  func showIncomingCall(sessionId: String, callerName: String, isVideo: Bool, completion: @escaping (Error?) -> Void) {
    let uuid = callMap[sessionId] ?? UUID()
    callMap[sessionId] = uuid

    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: callerName)
    update.localizedCallerName = callerName
    update.hasVideo = isVideo

    provider.reportNewIncomingCall(with: uuid, update: update, completion: completion)
  }

  func endCall(sessionId: String) {
    guard let uuid = callMap[sessionId] else {
      return
    }
    let action = CXEndCallAction(call: uuid)
    let transaction = CXTransaction(action: action)
    callController.request(transaction) { _ in }
    callMap.removeValue(forKey: sessionId)
  }

  func providerDidReset(_ provider: CXProvider) {
    callMap.removeAll()
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    action.fulfill()
  }
}

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private let callkitManager = O8MCallKitManager()

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    let ok = super.application(application, didFinishLaunchingWithOptions: launchOptions)

    if let flutterViewController = window?.rootViewController as? FlutterViewController {
      let channel = FlutterMethodChannel(name: "o8m/native_call_lifecycle", binaryMessenger: flutterViewController.binaryMessenger)
      channel.setMethodCallHandler { [weak self] call, result in
        guard let self else {
          result(FlutterError(code: "deallocated", message: "AppDelegate deallocated", details: nil))
          return
        }

        switch call.method {
        case "showIosIncomingCall":
          guard
            let args = call.arguments as? [String: Any],
            let sessionId = args["sessionId"] as? String,
            let callerName = args["callerName"] as? String
          else {
            result(FlutterError(code: "bad_args", message: "sessionId/callerName required", details: nil))
            return
          }
          let isVideo = (args["isVideo"] as? Bool) ?? false
          self.callkitManager.showIncomingCall(sessionId: sessionId, callerName: callerName, isVideo: isVideo) { error in
            if let error {
              result(FlutterError(code: "callkit_failed", message: error.localizedDescription, details: nil))
              return
            }
            result(nil)
          }

        case "endIosCall":
          guard
            let args = call.arguments as? [String: Any],
            let sessionId = args["sessionId"] as? String
          else {
            result(FlutterError(code: "bad_args", message: "sessionId required", details: nil))
            return
          }
          self.callkitManager.endCall(sessionId: sessionId)
          result(nil)

        default:
          result(FlutterMethodNotImplemented)
        }
      }
    }

    return ok
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
  }
}
