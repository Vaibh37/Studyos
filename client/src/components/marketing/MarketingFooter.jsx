import { Link } from "react-router";

import GithubMark from "./GithubMark";
import { FEATURE_REQUEST_URL } from "../../services/supportLinks";

const copyrightYear = new Date().getFullYear();
const copyrightYears = copyrightYear > 2026 ? `2026–${copyrightYear}` : "2026";

const columns = [
  {
    title: "Product",
    links: [
      ["Overview", "/#overview"],
      ["Study Planner", "/study-planner"],
      ["Academic Comeback Calculator", "/comeback"],
      ["Focus Timer", "/focus-timer"],
      ["Study Rooms", "/help#study-rooms"],
      ["Study Groups", "/study-groups"],
      ["Notes", "/notes"],
      ["Progress Tracking", "/progress"],
      ["Leaderboard", "/#leaderboard"],
    ],
  },
  {
    title: "Resources",
    links: [
      ["Documentation", "https://github.com/Vaibh37/Studyos#local-development"],
      ["Changelog", "/changelog"],
      ["Roadmap", "https://github.com/Vaibh37/Studyos#roadmap"],
      ["GitHub", "https://github.com/Vaibh37/Studyos"],
      ["Getting Started", "/start"],
    ],
  },
  {
    title: "Support",
    links: [
      ["Help Center", "/help"],
      ["Contact", "/contact"],
      ["Email Support", "mailto:devvaibhav37@gmail.com?subject=StudyOS%20Support"],
      ["Report a Bug", "https://github.com/Vaibh37/Studyos/issues/new"],
      ["Request a Feature", FEATURE_REQUEST_URL],
      ["Report Abuse", "mailto:devvaibhav37@gmail.com?subject=StudyOS%20Abuse%20Report"],
      ["System Status", "/status"],
    ],
  },
  {
    title: "Legal",
    links: [
      ["Privacy Policy", "/privacy"],
      ["Terms & Conditions", "/terms"],
      ["Cookie & Analytics Preferences", "/privacy#analytics-preferences"],
      ["Open-source License", "https://github.com/Vaibh37/Studyos/blob/main/LICENSE"],
      ["Branding Policy", "https://github.com/Vaibh37/Studyos/blob/main/BRANDING.md"],
    ],
  },
];

const clientRoutes = new Set(["/help", "/changelog", "/contact", "/status", "/privacy", "/terms"]);

function FooterLink({ label, href }) {
  if (clientRoutes.has(href.split("#")[0])) return <Link to={href}>{label}</Link>;
  const external = href.startsWith("https://");
  return <a href={href} target={external ? "_blank" : undefined} rel={external ? "noreferrer" : undefined}>{label}</a>;
}

function MarketingFooter() {
  return (
    <footer className="marketing-footer">
      <div className="marketing-shell">
        <div className="marketing-footer-grid">
          <div className="marketing-footer-brand">
            <Link className="marketing-brand" to="/">
              <span className="marketing-brand-mark">S</span>
              <span>StudyOS</span>
            </Link>
            <p>A connected workspace to plan, focus, track progress and study together.</p>
          </div>

          {columns.map(({ title, links }) => (
            <nav className="marketing-footer-column" aria-label={title} key={title}>
              <h2>{title}</h2>
              {links.map(([label, href]) => <FooterLink key={label} label={label} href={href} />)}
            </nav>
          ))}
        </div>

        <div className="marketing-footer-bottom">
          <span>© {copyrightYears} Vaibh37 and StudyOS contributors</span>
          <span>StudyOS by <a href="https://github.com/Vaibh37" target="_blank" rel="noreferrer">Vaibh37</a></span>
          <a href="https://github.com/Vaibh37/Studyos" target="_blank" rel="noreferrer" aria-label="StudyOS GitHub repository">
            <GithubMark size={17} />
          </a>
        </div>
      </div>
    </footer>
  );
}

export default MarketingFooter;
