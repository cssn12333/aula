// Aula para iPhone y iPad. La app no guarda cursos ni habla con ninguna IA: es la puerta a la Aula del Mac del
// estudiante. Lleva dentro un nodo de Tailscale (no hace falta la app de Tailscale), encuentra el Mac en su red privada
// y enseña la misma interfaz que el Mac: completa en el iPad, centrada en el asistente en el iPhone.
import SwiftUI

@main
struct AulaApp: App {
    /// Uno para toda la app (la app se crea una sola vez); las vistas lo observan.
    private let model = AppModel()
    @Environment(\.scenePhase) private var phase
    /// iOS pasa por .background → .inactive → .active al volver: recordamos si realmente estuvo en segundo plano
    /// (así Centro de Control o Face ID, que solo van a .inactive, no recargan nada, y volver del fondo sí se detecta siempre).
    @State private var wasInBackground = false

    var body: some Scene {
        WindowGroup {
            RootView(model: model)
                .task { await model.start() }
                .onChange(of: phase) { _, now in
                    if now == .background {
                        wasInBackground = true
                    } else if now == .active, wasInBackground {
                        wasInBackground = false
                        Task { await model.cameToForeground() }
                    }
                }
        }
    }
}
