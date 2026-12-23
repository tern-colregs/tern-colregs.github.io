export const byId = <T extends HTMLElement = HTMLElement>(name: string) => document.getElementById(name) as T
