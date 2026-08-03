import "./globals.css";

export const metadata = {
  title: "Konta — clareza para cuidar do seu dinheiro",
  description: "Sua assistente financeira para entender, planejar e cuidar melhor do seu dinheiro.",
  openGraph: {
    title: "Konta — clareza para cuidar do seu dinheiro",
    description: "Sua assistente financeira para entender, planejar e cuidar melhor do seu dinheiro.",
    images: ["https://nexo-financas-ia.eduardo007brazil.chatgpt.site/og.png"]
  }
};

export default function RootLayout({ children }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
