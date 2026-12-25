// Draws the dashboards in older replies; new ones have none.
// From the package's main entry, not "/genui-lib": that bundle has its own copy of the theme, so ThemeProvider's
// chart colours never reach its charts and they all come out in its built-in shades of blue.
export {
  openuiChatLibrary as library,
} from "@openuidev/react-ui";
