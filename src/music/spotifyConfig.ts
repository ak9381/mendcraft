// Spotify app Client ID for https://mendcraft.web.app.
// This is a public client ID, not a secret: Mendcraft uses the Authorization
// Code with PKCE flow, which has no client secret. Anyone can see this value
// in the shipped JavaScript, exactly as Spotify intends for PKCE apps.
// A build can still override it with the VITE_SPOTIFY_CLIENT_ID env variable
// (for example a fork with its own Spotify app).
export const SPOTIFY_PUBLIC_CLIENT_ID = 'b1dbc25e86174d99972c8bd3fa4cf99d';
