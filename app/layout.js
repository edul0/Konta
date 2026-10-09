import "./globals.css";

export const metadata = {
  title: "Desaperta — clareza para cuidar do seu dinheiro",
  description: "Sua assistente financeira para entender, planejar e cuidar melhor do seu dinheiro.",
  openGraph: {
    title: "Desaperta — clareza para cuidar do seu dinheiro",
    description: "Sua assistente financeira para entender, planejar e cuidar melhor do seu dinheiro.",
    images: ["https://konta-sable.vercel.app/og.png"]
  }
};

export default function RootLayout({ children }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
