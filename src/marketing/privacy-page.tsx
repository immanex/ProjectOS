import { Link } from "react-router-dom";
import { legal, type LegalSection } from "./legal";
import { LegalLayout } from "./legal-layout";

const email = <a href={`mailto:${legal.contactEmail}`}>{legal.contactEmail}</a>;

// Every statement here describes what the code does. Check it again when integrations change.
const sections: LegalSection[] = [
  {
    id: "what-we-collect",
    title: "What we collect",
    body: (
      <>
        <p>We collect only what ProjectOS needs to work:</p>
        <ul>
          <li><strong>Your account.</strong> Your name, email address and password. Passwords are stored only as secure hashes, by our sign-in provider.</li>
          <li><strong>What you add.</strong> Your workspaces, projects, tasks, decisions, files, messages and invitations.</li>
          <li><strong>Your assistant conversations.</strong> The questions you ask the AI assistant and its answers, saved so you can come back to them. They're private to you.</li>
          <li><strong>Information from apps you connect.</strong> Only what you choose. See <a href="#connected-apps">Connected apps</a>.</li>
          <li><strong>Activity.</strong> A record of important actions, such as who connected an app or confirmed a change, so your workspace has an audit trail.</li>
          <li><strong>Technical logs.</strong> Our hosting providers record details such as IP addresses, browser type and the time of each request, to keep ProjectOS running and secure.</li>
        </ul>
        <p>ProjectOS doesn't use advertising or analytics trackers. Your browser keeps your sign-in session and a few display preferences, such as your theme.</p>
      </>
    ),
  },
  {
    id: "connected-apps",
    title: "Connected apps",
    body: (
      <>
        <p>Connecting an app is always your choice, and you can disconnect it at any time. ProjectOS keeps the access tokens for connected apps encrypted, and never sends them to your browser.</p>
        <ul>
          <li><strong>Notion.</strong> ProjectOS reads the Notion pages and databases you give it access to. It adds the pages you choose so the assistant can use them, and keeps tasks in step with a Notion database you pick. It changes Notion only to sync those tasks, or to make a change you've approved.</li>
          <li><strong>Gmail and Google Calendar.</strong> See <a href="#google-user-data">Google user data</a>.</li>
          <li><strong>WhatsApp.</strong> You can upload a chat you've exported from WhatsApp, and ProjectOS stores its messages so the assistant can use them. ProjectOS never connects to your WhatsApp account.</li>
        </ul>
        <p>Information from a connected app is visible only to the people it's shared with, as you or the people who manage the connection choose.</p>
      </>
    ),
  },
  {
    id: "google-user-data",
    title: "Google user data",
    body: (
      <>
        <p>This section explains how ProjectOS accesses, uses, stores and shares information from your Google Account when you connect Gmail or Google Calendar.</p>
        <h3>What ProjectOS accesses</h3>
        <ul>
          <li><strong>Gmail, read-only.</strong> When you look for a conversation to add, ProjectOS searches your mailbox and shows the matches. When you add a conversation, it reads the messages and stores their text, so the assistant can use them. ProjectOS can't send, change or delete your email.</li>
          <li><strong>Google Calendar.</strong> When you ask, ProjectOS reads your list of calendars, and the events and busy times of the calendars you choose. It creates or changes an event only after you've reviewed the exact details and confirmed.</li>
          <li><strong>Your Google Account's email address</strong>, to show which account is connected.</li>
        </ul>
        <h3>How ProjectOS uses it</h3>
        <p>Only to provide the features you use: showing your conversations and events, answering your questions about them, and making the calendar changes you confirm. We don't sell Google user data or use it for advertising. Nobody at ProjectOS reads it unless you ask us to, it's needed for security, or the law requires it.</p>
        <h3>Sharing, and the AI assistant</h3>
        <p>When you ask the assistant a question, the parts of your information it needs, which can include Gmail and Calendar content, are sent to our AI provider, Microsoft Azure OpenAI, to write the answer. We don't use Google user data to train AI or machine-learning models, and Azure OpenAI doesn't use it to train its models. Otherwise, we share Google user data only with the providers that run ProjectOS for us, listed in <a href="#providers">Who processes it for us</a>.</p>
        <h3>Storage and deletion</h3>
        <p>Gmail conversations you add are kept until you remove them. Calendar events aren't stored, apart from the details of changes you confirm, which stay in your workspace's action history, and anything that appears in an assistant answer.</p>
        <p>Disconnecting Gmail or Google Calendar deletes the access tokens ProjectOS holds, and asks Google to revoke ProjectOS's access. You can also remove that access yourself in your <a href="https://myaccount.google.com/connections">Google Account settings</a>. To have the Google data stored in ProjectOS deleted, remove it in ProjectOS or email {email}.</p>
        <h3>Limited Use</h3>
        <p>ProjectOS's use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
      </>
    ),
  },
  {
    id: "how-we-use",
    title: "How we use information",
    body: (
      <>
        <ul>
          <li>To run ProjectOS and the features you choose, including the AI assistant.</li>
          <li>To keep accounts and workspaces secure, and to prevent abuse.</li>
          <li>To send the emails you need, such as sign-up confirmations, password resets and invitations.</li>
          <li>To meet our legal obligations.</li>
        </ul>
        <p>We don't sell your information, and we don't use it for advertising.</p>
      </>
    ),
  },
  {
    id: "providers",
    title: "Who processes it for us",
    body: (
      <>
        <p>A few service providers run parts of ProjectOS for us. They process information only to provide their service:</p>
        <ul>
          <li><strong>Supabase</strong>: the database, sign-in, file storage and server functions.</li>
          <li><strong>Vercel</strong>: hosting for the website.</li>
          <li><strong>Microsoft Azure OpenAI</strong>: writing the assistant's answers.</li>
          <li><strong>Google and Notion</strong>: only when you connect them, to exchange the information you ask for.</li>
        </ul>
        <p>These providers may process information in countries other than yours.</p>
      </>
    ),
  },
  {
    id: "your-choices",
    title: "Your choices",
    body: (
      <>
        <ul>
          <li>Remove pages, conversations and chats you've added, and disconnect apps, in Integrations.</li>
          <li>Ask us for a copy of your information, to correct it, or to delete your account, by emailing {email}.</li>
        </ul>
        <p>Depending on where you live, you may have further rights over your personal information. Email us to use them.</p>
      </>
    ),
  },
  {
    id: "security",
    title: "Security",
    body: <p>ProjectOS uses encrypted connections, encrypts the access tokens for connected apps, and checks every request against your workspace and project permissions. No service can promise perfect security, so please tell us at once if you think your account has been compromised.</p>,
  },
  {
    id: "retention",
    title: "How long we keep it",
    body: <p>We keep your information while your account is open. When you delete something, it's removed from ProjectOS, though copies can remain in backups for a short time. When an account is deleted, we delete its information, except where the law requires us to keep it.</p>,
  },
  {
    id: "children",
    title: "Children",
    body: <p>ProjectOS is a tool for work, and isn't meant for anyone under 16.</p>,
  },
  {
    id: "changes",
    title: "Changes to this policy",
    body: <p>If we change this policy, we'll update the date at the top. If a change is significant, we'll also tell you in ProjectOS or by email. Our <Link to="/terms">Terms of Service</Link> explain the rules for using ProjectOS.</p>,
  },
  {
    id: "contact",
    title: "Contact",
    body: <p>For questions or requests about your privacy, email {email}.</p>,
  },
];

export default function PrivacyPage() {
  return (
    <LegalLayout
      intro={<p>This policy explains what information ProjectOS collects, how it's used, and the choices you have. In it, "ProjectOS", "we" and "us" mean the team that runs ProjectOS. Questions are welcome at {email}.</p>}
      sections={sections}
      title="Privacy Policy"
    />
  );
}
