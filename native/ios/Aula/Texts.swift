// Los textos de las pantallas propias de la app (el resto es la interfaz de Aula, que ya viene en su idioma).
import Foundation

enum Texts {
    static let spanish = Locale.preferredLanguages.first?.hasPrefix("es") ?? false
    static func t(_ es: String, _ en: String) -> String { spanish ? es : en }

    static var starting: String { t("Preparando tu red privada…", "Setting up your private network…") }
    static var signInTitle: String { t("Conecta con tu Aula", "Connect to your Aula") }
    static var signInBody: String { t("Aula vive en tu Mac o en tu servidor. Para llegar a ella desde aquí, inicia sesión en Tailscale con la misma cuenta que usaste allí. Solo se hace una vez.", "Aula lives on your Mac or your server. To reach it from here, sign in to Tailscale with the same account you used there. You only do this once.") }
    static var signInAction: String { t("Iniciar sesión en Tailscale", "Sign in to Tailscale") }
    static var signInAfter: String { t("Cuando termines, la página se cierra sola y Aula sigue.", "When you’re done, the page closes by itself and Aula carries on.") }
    static var approvalTitle: String { t("Falta aprobar este dispositivo", "This device needs approval") }
    static var approvalBody: String { t("Tu red de Tailscale pide aprobar los dispositivos nuevos. Quien la administra puede hacerlo en su panel; en cuanto lo haga, Aula sigue sola.", "Your Tailscale network asks for new devices to be approved. Whoever manages it can do so in the admin panel; Aula carries on by itself once they do.") }
    static var lookingTitle: String { t("No encuentro tu Aula", "I can’t find your Aula") }
    static var lookingBody: String { t("En tu Mac, abre Aula → Ajustes → «Aula en tus dispositivos», enciéndelo e inicia sesión en Tailscale con esta misma cuenta. Si tu Aula es un servidor, comprueba que está en marcha y en Tailscale con esta cuenta.", "On your Mac, open Aula → Settings → “Aula on your devices”, turn it on and sign in to Tailscale with this same account. If your Aula is a server, check that it is running and on Tailscale with this account.") }
    static var unreachableTitle: String { t("Tu Aula no responde", "Your Aula isn’t answering") }
    static func unreachableBody(_ mac: String?) -> String {
        let name = mac ?? "aula-mac"
        return t("Encontré «\(name)» en tu red, pero Aula no contesta. Comprueba que el equipo está encendido (un Mac, despierto y con Aula abierta). Lo vuelvo a intentar cada pocos segundos.", "I found “\(name)” on your network, but Aula isn’t answering. Check that the computer is on (a Mac, awake and with Aula open). I’ll keep trying every few seconds.")
    }
    static var chooseTitle: String { t("¿Qué Aula abres?", "Which Aula do you want to open?") }
    /// Lo que se dice sobre la lista: con una sola Aula (se llegó con «Abrir otra Aula») no se habla de «más de una».
    static func chooseBody(_ count: Int) -> String {
        count > 1
            ? t("Hay más de una Aula en tu red. Elige una: la próxima vez se abre sola. Para cambiar, Ajustes → Abrir otra Aula.", "There is more than one Aula on your network. Choose one: next time it opens by itself. To change, Settings → Open another Aula.")
            : t("Ahora mismo esta es la única Aula de tu red. Tócala para abrirla; si enciendes otra, aparecerá aquí.", "Right now this is the only Aula on your network. Tap it to open it; if you turn on another one, it will show up here.")
    }
    static var chooseOffline: String { t("sin conexión", "offline") }
    static var chooseAnother: String { t("Abrir otra Aula", "Open another Aula") }
    static var failedTitle: String { t("La red privada no arranca", "The private network won’t start") }
    static var timeoutBody: String { t("La red privada está tardando demasiado en responder. Comprueba tu conexión a internet e inténtalo de nuevo.", "The private network is taking too long to respond. Check your internet connection and try again.") }
    static var retry: String { t("Reintentar", "Try again") }
    static var signOut: String { t("Cerrar sesión de Tailscale", "Sign out of Tailscale") }
    static var deleteTailscale: String { t("Cómo borrar tu cuenta de Tailscale", "How to delete your Tailscale account") }
    static var signOutConfirm: String { t("Este dispositivo dejará de estar en tu red privada. Tus cursos siguen en tu Mac.", "This device will leave your private network. Your courses stay on your Mac.") }
    static var cancel: String { t("Cancelar", "Cancel") }

    // Aula para Mac: esta app es la ventana; Aula vive en el Mac.
    static var macLink: String { t("¿Aún no tienes Aula en tu Mac?", "Don’t have Aula on your Mac yet?") }
    static var macTitle: String { t("Aula para Mac", "Aula for Mac") }
    static var macBody: String { t("Esta app es la ventana a tu Aula: tus cursos, la IA y tus datos viven en tu Mac. Aula para Mac es gratis y de código abierto. Descárgala en tu Mac, ábrela y enciende «Aula en tus dispositivos» en Ajustes.", "This app is the window to your Aula: your courses, the AI and your data live on your Mac. Aula for Mac is free and open source. Download it on your Mac, open it and turn on “Aula on your devices” in Settings.") }
    static var macOpen: String { t("Abrir la página de descarga", "Open the download page") }
    static var macShare: String { t("Enviar el enlace a mi Mac", "Send the link to my Mac") }
    static var macAddress: String { "github.com/luumlabs/aula" }
    static var done: String { t("Hecho", "Done") }

    // Lo legal: la política de privacidad y las licencias, a mano en todas las pantallas de espera
    static var privacyLink: String { t("Política de privacidad", "Privacy policy") }
    static var licensesLink: String { t("Licencias", "Licenses") }
    static var licensesTitle: String { t("Licencias", "Licenses") }
    static var licensesIntro: String { t("Aula es software libre de Luum Labs, con la licencia GNU AGPL v3 y sin ninguna garantía: puedes conseguir su código y compartirlo con esa misma licencia. La app lleva dentro el componente de Tailscale (TailscaleKit) y el código de Go que usa; aquí están sus licencias.", "Aula is free software by Luum Labs, under the GNU AGPL v3 and with no warranty: you can get its source code and share it under the same license. The app also carries Tailscale’s component (TailscaleKit) and the Go code it uses; here are their licenses.") }
    static var licensesSource: String { t("El código de Aula", "Aula’s source code") }
    static var licensesMissing: String { t("Esta copia de la app no trae los avisos de licencia. Están en github.com/luumlabs/aula.", "This copy of the app doesn’t carry the license notices. They are at github.com/luumlabs/aula.") }

    // La demostración
    static var demoAction: String { t("Probar con un curso de ejemplo", "Try it with an example course") }
    static var demoBar: String { t("Demostración · nada se guarda", "Demo · nothing is saved") }
    static var demoExit: String { t("Salir", "Exit") }
    static var demoUnavailable: String { t("Esto no está en la demostración. Conecta con tu Mac para usar Aula entera.", "This isn’t part of the demo. Connect to your Mac to use all of Aula.") }

    static var demoChatReply: String { t("Esto es la demostración: aquí solo puedo enseñarte este cuestionario de ejemplo. Con Aula en tu Mac te respondo con tus cursos y tus materiales.", "This is the demo, so here I can only show you this sample quiz. With Aula on your Mac, I answer from your own courses and materials.") }

    /// Los tres pasos de la conexión (1…3).
    static func step(_ n: Int) -> String {
        switch n {
        case 1: return t("Inicia sesión", "Sign in")
        case 2: return t("Encuentra tu Aula", "Find your Aula")
        default: return t("Escribe el código", "Type the code")
        }
    }
    static func stepsLabel(_ current: Int) -> String { t("Paso \(current) de 3: \(step(current))", "Step \(current) of 3: \(step(current))") }
}
