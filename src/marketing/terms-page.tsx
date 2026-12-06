import { Link } from "react-router-dom";
import { legal, type LegalSection } from "./legal";
import { LegalLayout } from "./legal-layout";

const email = <a href={`mailto:${legal.contactEmail}`}>{legal.contactEmail}</a>;

const sections: LegalSection[] = [
  {
    id: "your-account",
    title: "Your account",
    body: (
      <ul>
        <li>Give accurate information when you sign up, and keep your password safe.</li>
        <li>You're responsible for what happens in your account. Tell us at once if you think someone else has used it.</li>
        <li>You must be at least 16 to use ProjectOS.</li>
      </ul>
    ),
  },
  {
    id: "workspaces",
    title: "Workspaces and teams",
    body: <p>A workspace's owners and admins decide who belongs to it, what each person can do, and which apps it connects. If you join someone else's workspace, the people it's shared with can see what you add there.</p>,
  },
  {
    id: "your-content",
    title: "Your content",
    body: (
      <>
        <p>You own what you add to ProjectOS. You give us permission to store, process and display it only as needed to provide ProjectOS to you and your team. That includes sending the relevant parts to our AI provider when you ask the assistant a question, as our <Link to="/privacy">Privacy Policy</Link> explains.</p>
        <p>Make sure you have the right to add what you add, such as emails, files and exported chats that include other people's information.</p>
      </>
    ),
  },
  {
    id: "connected-apps",
    title: "Connected apps",
    body: <p>When you connect an app such as Notion, Gmail or Google Calendar, you allow ProjectOS to access it as described when you connect it and in our <Link to="/privacy">Privacy Policy</Link>. Your use of those apps is also covered by their own terms. ProjectOS changes another app only when you've reviewed and confirmed the change, or set up a sync that keeps it up to date, and you're responsible for the changes you confirm.</p>,
  },
  {
    id: "assistant",
    title: "The AI assistant",
    body: <p>The assistant answers from the information you've made available to it, and its answers can still be incomplete or wrong. Check anything important before you rely on it. You decide what to act on.</p>,
  },
  {
    id: "acceptable-use",
    title: "Acceptable use",
    body: (
      <>
        <p>Don't use ProjectOS to:</p>
        <ul>
          <li>break the law, or infringe other people's rights;</li>
          <li>get into accounts, workspaces or information you're not allowed to see;</li>
          <li>interfere with ProjectOS, test its security without our permission, or get around its limits;</li>
          <li>upload malware, or send spam.</li>
        </ul>
      </>
    ),
  },
  {
    id: "availability",
    title: "Availability and changes",
    body: <p>ProjectOS is under active development. Features can change or be withdrawn, and the service can sometimes be unavailable. If we introduce paid features, we'll tell you their prices before you're charged.</p>,
  },
  {
    id: "ending",
    title: "Ending your use",
    body: <p>You can stop using ProjectOS at any time, and ask us to delete your account. We may suspend or close an account that breaks these terms or puts others at risk. Where we reasonably can, we'll tell you first.</p>,
  },
  {
    id: "disclaimers",
    title: "Disclaimers",
    body: <p>To the extent the law allows, ProjectOS is provided "as is", without warranties of any kind, including that it will be uninterrupted, error-free or fit for a particular purpose.</p>,
  },
  {
    id: "liability",
    title: "Limitation of liability",
    body: <p>To the extent the law allows, ProjectOS isn't liable for indirect or consequential losses, or for lost profits, revenue or data. Our total liability for any claim relating to ProjectOS is limited to the amount you paid us for it in the 12 months before the claim. Nothing in these terms limits liability that the law doesn't allow us to limit.</p>,
  },
  {
    id: "changes",
    title: "Changes to these terms",
    body: <p>If we change these terms, we'll update the date at the top. If a change is significant, we'll tell you in ProjectOS or by email before it takes effect. If you keep using ProjectOS after that, you accept the new terms.</p>,
  },
  {
    id: "contact",
    title: "Contact",
    body: <p>For questions about these terms, email {email}.</p>,
  },
];

export default function TermsPage() {
  return (
    <LegalLayout
      intro={<p>These terms apply when you use ProjectOS. By creating an account or using ProjectOS, you agree to them. If you use ProjectOS for an organization, you confirm that you can agree to them on its behalf.</p>}
      sections={sections}
      title="Terms of Service"
    />
  );
}
