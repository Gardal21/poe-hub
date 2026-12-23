// Stand-in for the overlay's settings store: the parser only asks for the language and saved runes.
export function AppConfig(widget?: string) {
  return widget ? { savedAugments: {} } : { language: 'en' }
}
