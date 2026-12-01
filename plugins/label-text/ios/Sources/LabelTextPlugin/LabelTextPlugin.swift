import Capacitor
import Foundation
import UIKit
import Vision

/**
 * Reads the text printed on a label photo with Apple's Vision framework.
 * Everything happens on the phone: the photo is not sent anywhere and no account is needed.
 */
@objc(LabelTextPlugin)
public class LabelTextPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LabelTextPlugin"
    public let jsName = "LabelText"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise)
    ]

    /// Takes `base64`, an upright JPEG or PNG, and resolves with `text`: one printed line per line, top to bottom.
    @objc public func read(_ call: CAPPluginCall) {
        guard let base64 = call.getString("base64"),
              let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters),
              let image = UIImage(data: data),
              let picture = image.cgImage else {
            call.reject("The photo could not be opened.")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let request = VNRecognizeTextRequest { request, error in
                if let error = error {
                    call.reject(error.localizedDescription)
                    return
                }
                let found = request.results as? [VNRecognizedTextObservation] ?? []
                let lines = found.compactMap { $0.topCandidates(1).first?.string }
                call.resolve(["text": lines.joined(separator: "\n")])
            }
            request.recognitionLevel = .accurate
            // Report what is printed. Ingredient names are not dictionary words, and a "corrected"
            // ingredient would be worse than a misread one.
            request.usesLanguageCorrection = false
            do {
                try VNImageRequestHandler(cgImage: picture, orientation: .up, options: [:]).perform([request])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }
}
