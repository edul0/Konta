import "./globals.css";

export const metadata = {
  title: "Nexo — sua vida financeira, em um só lugar",
  description: "Renda, benefícios e inteligência artificial para cuidar melhor do seu dinheiro."
};

export default function RootLayout({ children }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
