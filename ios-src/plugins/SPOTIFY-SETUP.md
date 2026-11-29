# MendcraftSpotify setup (iPhone is the music player)

`MendcraftSpotifyPlugin.swift` drives Spotify on the iPhone through App Remote.
Spotify plays on the iPhone, to the Bluetooth speaker paired with it. The laptop
never plays audio: its speaker presses go over the relay to the iPhone.

1. **Swift package**: `https://github.com/spotify/ios-sdk`, version 5.0.1, product
   `SpotifyiOS`, added to the App target. Without it the plugin builds as a stub
   that answers `available: false`.
2. **Copy** `MendcraftSpotifyPlugin.swift` into `ios/App/App` and add it to the App target.
3. **Register** in `MendcraftViewController.capacitorDidLoad()` (the live one is
   `ios-src/MendcraftViewController.swift`):
   `bridge?.registerPluginInstance(MendcraftSpotifyPlugin())`
4. **Info.plist**:
   ```xml
   <key>LSApplicationQueriesSchemes</key>
   <array><string>spotify</string></array>
   <key>CFBundleURLTypes</key>
   <array><dict>
     <key>CFBundleURLName</key><string>app.mendcraft.relay</string>
     <key>CFBundleURLSchemes</key><array><string>mendcraft-relay</string></array>
   </dict></array>
   ```
5. **Open-URL hook**. The app uses scenes, so Spotify's callback arrives in the
   scene delegate. Add both:
   - `SceneDelegate.scene(_:openURLContexts:)`, first line:
     `for c in URLContexts { MendcraftSpotifyPlugin.handleOpenURL(c.url) }`
   - `AppDelegate.application(_:open:options:)`, before the Capacitor proxy line:
     `if MendcraftSpotifyPlugin.handleOpenURL(url) { return true }`
6. **Spotify dashboard**: redirect URI `mendcraft-relay://spotify-callback`, bundle id
   `app.mendcraft.relay`. The web bundle passes `VITE_SPOTIFY_CLIENT_ID` to `connect()`.

On the iPhone: install Spotify and sign in. The first press opens Spotify once for
permission and returns to Mendcraft. After that, presses play on the iPhone.
App Remote needs the Spotify app running. iOS may suspend it after a long pause,
and the next press then wakes it again.
