import "../styles/marketing.css";
import "../styles/landing-polish.css";

import Seo from "../components/Seo";
import MarketingNav from "../components/marketing/MarketingNav";
import Hero from "../components/marketing/Hero";
import ProductStory from "../components/marketing/ProductStory";
import ConnectedSystem from "../components/marketing/ConnectedSystem";
import FeatureShowcase from "../components/marketing/FeatureShowcase";
import HowItWorks from "../components/marketing/HowItWorks";
import GuestModeSection from "../components/marketing/GuestModeSection";
import PrivacySection from "../components/marketing/PrivacySection";
import FinalCTA from "../components/marketing/FinalCTA";
import MarketingFooter from "../components/marketing/MarketingFooter";

const homeStructuredData = {
  "@context":
    "https://schema.org",

  "@graph": [
    {
      "@type":
        "WebSite",

      "@id":
        "https://studyos37.space/#website",

      url:
        "https://studyos37.space/",

      name:
        "StudyOS",

      alternateName:
        ["Study OS", "studyos37.space"],

      publisher: { "@id": "https://studyos37.space/#maintainer" },

      description:
        "Plan tasks, organize subjects and notes, run focus sessions, track progress, and use an optional leaderboard in one student productivity workspace.",
    },

    {
      "@type":
        "WebApplication",

      "@id":
        "https://studyos37.space/#app",

      url:
        "https://studyos37.space/",

      name:
        "StudyOS",

      applicationCategory:
        "EducationalApplication",

      creator: { "@id": "https://studyos37.space/#maintainer" },

      publisher: { "@id": "https://studyos37.space/#maintainer" },

      operatingSystem:
        "Any",

      description:
        "Plan tasks, organize subjects and notes, run focus sessions, track progress, and use an optional leaderboard in one student productivity workspace.",
    },
    {
      "@type": "Person",
      "@id": "https://studyos37.space/#maintainer",
      name: "Vaibh37",
      url: "https://github.com/Vaibh37",
    },
  ],
};

function Landing() {
  return (
    <div className="marketing-page marketing-home">
      <Seo
        title="StudyOS by Vaibh37 | Study Planner & Focus Timer"
        description="Plan tasks, organize subjects and notes, run focus sessions, track progress, and use an optional leaderboard in one student productivity workspace."
        path="/"
        structuredData={homeStructuredData}
      />

      <div id="marketing-top-sentinel" aria-hidden="true" />
      <MarketingNav />

      <main>
        <Hero />
        <ProductStory />
        <ConnectedSystem />
        <FeatureShowcase />
        <HowItWorks />
        <GuestModeSection />
        <PrivacySection />
        <FinalCTA />
      </main>

      <MarketingFooter />
    </div>
  );
}

export default Landing;
