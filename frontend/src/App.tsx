import './App.css'

const modules = [
  {
    number: '01',
    title: 'Academic hub',
    description: 'Find syllabus details, announcements, and events in one place.',
    status: 'Foundation',
  },
  {
    number: '02',
    title: 'Peer learning',
    description: 'Discuss questions and share useful study resources.',
    status: 'Planned',
  },
  {
    number: '03',
    title: 'Project network',
    description: 'Showcase projects and connect with potential teammates.',
    status: 'Planned',
  },
  {
    number: '04',
    title: 'Grounded AI assistant',
    description: 'Get answers based on approved college content, with sources.',
    status: 'Later phase',
  },
]

function App() {
  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href="#home" aria-label="Student Partner home">
          <span className="brand-mark" aria-hidden="true">SP</span>
          <span>Student Partner</span>
        </a>
        <span className="phase-label">Project foundation</span>
      </header>

      <section className="hero" id="home" aria-labelledby="hero-title">
        <p className="eyebrow">One campus. Shared knowledge.</p>
        <h1 id="hero-title">A better starting point for student life.</h1>
        <p className="hero-copy">
          Academic information, peer support, and student projects—together in
          one place.
        </p>
        <a className="primary-link" href="#modules">
          Explore the project <span aria-hidden="true">↓</span>
        </a>
      </section>

      <section className="modules" id="modules" aria-labelledby="modules-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">The roadmap</p>
            <h2 id="modules-title">Built in phases, with students in mind.</h2>
          </div>
          <p>
            We’re starting with a reliable platform foundation. Collaboration
            and AI features will follow as the core experience takes shape.
          </p>
        </div>
        <div className="module-grid">
          {modules.map((module) => (
            <article className="module-card" key={module.number}>
              <div className="card-meta">
                <span className="module-number">{module.number}</span>
                <span className="module-status">{module.status}</span>
              </div>
              <h3>{module.title}</h3>
              <p>{module.description}</p>
            </article>
          ))}
        </div>
      </section>

      <footer className="footer">
        <span>Made for students, shaped together.</span>
        <span>AI-Powered Student Partner · Phase II</span>
      </footer>
    </main>
  )
}

export default App
