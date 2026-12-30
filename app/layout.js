import './globals.css';

export const metadata = {
  title: 'Crypto Screener & Trading Journal',
  description: 'Dashboard pemindai peluang pasar kripto real-time dan jurnal trading',
};

export default function RootLayout({ children }) {
  return (
    <html lang="id" className="dark">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased selection:bg-emerald-500/30 selection:text-emerald-200">
        {children}
      </body>
    </html>
  );
}
