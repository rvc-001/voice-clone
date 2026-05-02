import Link from "next/link";

export default function OfflinePage() {
  return (
    <main className="min-h-screen px-6 py-16">
      <div className="mx-auto flex min-h-[80vh] max-w-4xl items-center justify-center">
        <section className="panel-strong rise-in max-w-2xl rounded-[2rem] px-8 py-10 text-center md:px-12">
          <p className="section-label text-xs text-muted">Offline Shell</p>
          <h1 className="mt-4 font-serif text-4xl tracking-tight text-foreground md:text-5xl">
            Analysis requires a network connection.
          </h1>
          <p className="mt-5 text-base leading-8 text-muted md:text-lg">
            The installed interface is available offline, but inference depends
            on Hugging Face-hosted model endpoints. Reconnect to continue audio
            analysis.
          </p>
          <Link
            className="mt-8 inline-flex rounded-full border border-[rgba(55,43,31,0.16)] bg-[rgba(255,250,242,0.92)] px-6 py-3 text-sm font-semibold tracking-[0.2em] text-accent-strong uppercase transition hover:bg-white"
            href="/"
          >
            Return to Console
          </Link>
        </section>
      </div>
    </main>
  );
}
