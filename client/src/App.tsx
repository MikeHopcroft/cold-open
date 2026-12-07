export default function App() {
  return (
    <div className="page">
      <header className="masthead">
        <a className="wordmark" href="/" aria-label="cold-open home">
          cold-open<span aria-hidden="true">.</span>
        </a>
        <span className="edition">A work in progress</span>
      </header>

      <main>
        <section className="intro" aria-labelledby="headline">
          <p className="eyebrow">For the stories still taking shape</p>
          <h1 id="headline">Every story starts with a possibility.</h1>
          <p className="lede">
            cold-open is an experimental workspace for creative writers and AI
            collaborators. A place for your drafts, research, notes, and
            conversations to come together.
          </p>
          <a className="project-link" href="https://github.com/MikeHopcroft/cold-open">
            Follow the project on GitHub <span aria-hidden="true">&rarr;</span>
          </a>
        </section>

        <section className="principles" aria-label="What we are exploring">
          <article>
            <p className="chapter" aria-hidden="true">01 / Gather</p>
            <h2>Keep the whole story close.</h2>
            <p>Your manuscript and the ideas behind it belong in the same workspace.</p>
          </article>
          <article>
            <p className="chapter" aria-hidden="true">02 / Collaborate</p>
            <h2>A partner in the process.</h2>
            <p>Explore a creative back-and-forth with AI, with the author in charge.</p>
          </article>
          <article>
            <p className="chapter" aria-hidden="true">03 / Explore</p>
            <h2>Leave room for another direction.</h2>
            <p>A history of your work can make it easier to try something new.</p>
          </article>
        </section>

        <aside className="notice" aria-label="Development status">
          <strong>Early development.</strong> This release serves this introductory
          page only. Writing and AI collaboration features are not implemented yet.
        </aside>
      </main>

      <footer>cold-open / Make space for what comes next.</footer>
    </div>
  );
}
