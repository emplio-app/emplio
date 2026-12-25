// The page they were on before a chat, for the arrow in the chat's header (template.tsx keeps it)
let last = "/home";
export const lastPage = () => last;
export const keepPage = (href: string) => void (last = href);
