export const metadata = { title: "POS Admin" };

export default function RootLayout({ children }) {
  return (
    <html lang="id" suppressHydrationWarning>
      <body style={{ fontFamily: "system-ui, Arial, sans-serif" }}>
        {children}
      </body>
    </html>
  );
}
