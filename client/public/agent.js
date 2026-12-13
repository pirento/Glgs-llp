// WebMCP: tells in-browser AI agents what this site is and how to reach the shop. Read-only, no login data.
const info = {
  name: 'GLGS JEWELLERS LLP',
  about: 'Private gold and silver billing software; sign-in is for invited shop staff only.',
  email: 'glgs.jewellers.llp@gmail.com',
  pages: ['/about.html', '/contact.html', '/terms.html', '/llms.txt'],
};
navigator.modelContext?.registerTool?.({
  name: 'get_shop_info',
  description: 'Get what this site is and how to contact GLGS JEWELLERS LLP.',
  inputSchema: { type: 'object', properties: {} },
  execute: async () => ({ content: [{ type: 'text', text: JSON.stringify(info) }] }),
});
