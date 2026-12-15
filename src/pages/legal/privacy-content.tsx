import { LEGAL } from "@shared/legal";
import { A, LegalDoc, Mail, Purpose, Section, To, Ul } from "./legal-ui";

const AP = "https://www.autoriteitpersoonsgegevens.nl";

/** Dutch is the leading text; English is a translation of it. No app providers needed (tests render it as is). */
export function PrivacyNl() {
  return (
    <LegalDoc
      title="Privacyverklaring"
      updated={LEGAL.privacyUpdated}
      summary={
        <>
          <li>Windesheim Readers is een studentenproject van Silke Pilon, geen dienst van Windesheim.</li>
          <li>Ik bewaar alleen wat de app nodig heeft: je e-mailadres, je naam en je leervoortgang.</li>
          <li>Geen advertenties, geen trackers, geen analytics. Ik verkoop of deel je gegevens niet voor geld.</li>
          <li>Wat je aan de AI-tutor vraagt of uitlegt gaat naar een AI-dienst, zonder je naam of e-mailadres, en wordt niet op de server bewaard.</li>
          <li>Je downloadt al je gegevens of verwijdert je account wanneer je wilt, in je profiel.</li>
          <li>Na 12 maanden zonder activiteit verwijder ik je account automatisch.</li>
        </>
      }
    >
      <Section n={1} title="Wie is verantwoordelijk?">
        <p>
          Windesheim Readers (deze site, de app en de Discord-bot) wordt gemaakt en beheerd door <strong>Silke Pilon</strong>, student HBO-ICT
          aan Windesheim, als privépersoon. Ik ben de verwerkingsverantwoordelijke voor je gegevens onder de Algemene Verordening
          Gegevensbescherming (AVG).
        </p>
        <p>
          Dit is <strong>geen officiële dienst van Windesheim</strong>. Windesheim is niet verantwoordelijk voor deze site en krijgt je gegevens
          niet. Je logt wel in met je Windesheim-e-mailadres, zodat alleen studenten en medewerkers erbij kunnen.
        </p>
        <p>
          Vragen of verzoeken over je gegevens? Mail naar <Mail />.
        </p>
      </Section>

      <Section n={2} title="Welke gegevens, waarvoor en hoe lang">
        <p>Per doel zie je welke gegevens ik gebruik, op welke grond (artikel 6 AVG) en hoe lang ik ze bewaar.</p>
        <Purpose
          title="Account en inloggen"
          data="Je e-mailadres en naam (bij het aanmaken het deel vóór de @, voor studenten meestal je studentnummer), je rol en taal, en de datum waarop je voor het laatst actief was (voor de opruimregel in 5). Een inloglink, en daarna een sessie met je IP-adres en browsergegevens (user agent)."
          basis="Uitvoering van de overeenkomst: zonder account werkt de app niet."
          keep="Je accountgegevens tot je account verwijderd wordt. Een inloglink 15 minuten, een sessie tot hij verloopt (maximaal 30 dagen)."
        />
        <Purpose
          title="Misbruik tegengaan"
          data="Een lijst van verstuurde inlogmails met het e-mailadres en een ingekort IP-adres, zodat niemand de site kan gebruiken om mensen te spammen."
          basis="Gerechtvaardigd belang: de site en mailboxen beschermen tegen misbruik."
          keep="2 dagen."
        />
        <Purpose
          title="Leren en voortgang"
          data="Welke lessen je las, je quiz- en uitlegscores, je flashcardplanning, per vraag of je hem goed of fout had, waar je was in een luisterles, je XP, streak, badges en quests, en je oefenkennismetingen."
          basis="Uitvoering van de overeenkomst."
          keep="Tot je account verwijderd wordt."
        />
        <Purpose
          title="AI-functies (tutor, open vragen, Leg het uit)"
          data="De tekst die je typt gaat samen met de pagina's van de reader naar een AI-dienst (zie 4), die een antwoord of score teruggeeft. Je naam en e-mailadres gaan niet mee. De server bewaart alleen je score en een teller van hoe vaak je de AI per dag gebruikt."
          basis="Uitvoering van de overeenkomst."
          keep="Je chat wordt niet bewaard: hij is weg als je de pagina sluit. Scores tot je account verwijderd wordt, de dagteller 30 dagen."
        >
          Zet geen persoonlijke of gevoelige informatie in je vragen aan de tutor.
        </Purpose>
        <Purpose
          title="Ranglijst, Quiz Battle en wat anderen zien"
          data="Je weergavenaam (je bijnaam, anders het deel van je e-mailadres vóór de @, voor studenten meestal je studentnummer), XP, streak en level."
          basis="Uitvoering van de overeenkomst. Je kunt je van de ranglijst halen in je profiel."
          keep="Zolang je account bestaat."
        >
          In een Quiz Battle zien medespelers altijd je weergavenaam, ook als je niet op de ranglijst staat. Wie de link van een battle
          heeft, ziet een voorbeeldafbeelding met de naam van de host, de les en het aantal spelers. Kies een bijnaam in je profiel als je
          je studentnummer niet wilt laten zien.
        </Purpose>
        <Purpose
          title="Echte kennismetingen uit DPD (optioneel)"
          data="Het e-mailadres waarmee je bij het Datapuntendashboard inlogt (meestal voornaam.achternaam@windesheim.nl) en je scores per kennismeting, onderwerp en activiteit. De inloglink van DPD en de sessie bij DPD gebruikt de server één keer in het geheugen; ze worden nooit opgeslagen of gelogd."
          basis="Toestemming: jij start de import. Je trekt je toestemming in door je DPD-gegevens te verwijderen op de kennismetingpagina."
          keep="Tot je ze verwijdert of je account verwijderd wordt."
        />
        <Purpose
          title="Discord (optioneel)"
          data="Bij koppelen: je Discord-ID, je Discord-naam en de datum. Met Linked Roles ook versleutelde toegangssleutels (rechten: identify en role_connections.write). Ik stuur Discord je level, XP, streak, aantal badges en, alleen als je op de ranglijst staat, je weergavenaam. In een kanaal plaatst de bot afbeeldingen met namen, avatars en scores. Verder: je antwoorden op de dagvraag en een gebruikslog (commando, les, score)."
          basis="Toestemming: jij koppelt je account. Ontkoppel wanneer je wilt in je profiel; ik trek de sleutels dan in bij Discord."
          keep="De koppeling tot je ontkoppelt of je account verwijdert. Dagvraag-antwoorden 12 maanden, het gebruikslog 90 dagen. Gebruik je de bot zonder te koppelen, dan bewaar ik alleen je Discord-ID bij die antwoorden en dat log."
        >
          Voor Discord zelf geldt het privacybeleid van Discord.
        </Purpose>
        <Purpose
          title="Feedback en foutmeldingen"
          data="Je bericht, een screenshot als je die toevoegt, en technische gegevens: de pagina, appversie, browser (user agent), schermgrootte, taal, thema en een eventuele foutmelding. Beheerders zien daarbij je naam en e-mailadres."
          basis="Gerechtvaardigd belang: fouten oplossen en de app verbeteren."
          keep="Een screenshot tot 90 dagen nadat je melding is afgehandeld. Het bericht tot je account verwijderd wordt."
        >
          Is een melding nuttig, dan kan ik hem overnemen in een openbare GitHub-issue. Daarin staan nooit je naam, je e-mailadres (ook
          niet als je het in je bericht typte), je screenshot of je volledige browsergegevens.
        </Purpose>
      </Section>

      <Section n={3} title="Wat ik niet doe">
        <Ul>
          <li>Geen advertenties, trackingcookies, analytics of pixels van derden. Lettertypes en scripts komen van de eigen server.</li>
          <li>Ik verkoop je gegevens niet en geef ze niet aan anderen voor hun eigen doelen.</li>
          <li>Geen geautomatiseerde besluiten met gevolgen voor jou. XP, levels en AI-scores zijn een spel en oefening, geen beoordeling.</li>
          <li>Ik deel niets met Windesheim of je docenten.</li>
        </Ul>
      </Section>

      <Section n={4} title="Wie je gegevens nog meer verwerkt">
        <p>Voor een paar onderdelen gebruik ik diensten van andere bedrijven. Zij krijgen alleen wat nodig is:</p>
        <Ul>
          <li>
            <strong>Cloudflare</strong> (VS): al het verkeer naar de site gaat via het netwerk van Cloudflare, voor beveiliging en een snelle
            verbinding. Cloudflare ziet daarbij je IP-adres en je verzoeken.
          </li>
          <li>
            <strong>Resend</strong> (VS): verstuurt de inlogmails, met je e-mailadres en de inloglink.
          </li>
          <li>
            <strong>Google</strong> (Gemini API, betaalde versie): maakt lesmateriaal en audio uit de readers, en beantwoordt of beoordeelt wat
            je aan de AI vraagt. Onder de betaalde voorwaarden gebruikt Google die tekst niet om zijn producten te verbeteren; Google bewaart
            hem kort om misbruik op te sporen.
          </li>
          <li>
            <strong>Anthropic</strong> (VS): hetzelfde, met de Claude-modellen. Anthropic traint niet op deze gegevens en verwijdert ze volgens
            zijn beleid binnen 30 dagen.
          </li>
          <li>
            De app kan ook met <strong>OpenAI</strong> of <strong>OpenRouter</strong> werken. Die gebruik ik nu niet; ga ik dat doen, dan pas
            ik eerst deze verklaring aan.
          </li>
          <li>
            <strong>Discord</strong> (VS): alleen als je de Discord-functies gebruikt.
          </li>
          <li>
            <strong>DPD</strong> (dpd.hbo-ict.org): alleen als je je kennismetingen importeert. De server logt dan één keer namens jou in.
          </li>
          <li>
            <strong>GitHub</strong> (VS): alleen de geanonimiseerde feedback uit 2.
          </li>
        </Ul>
        <p>
          Gaan gegevens naar een land buiten de Europese Economische Ruimte, dan gebeurt dat op basis van het EU-VS Data Privacy Framework of de
          standaardcontractbepalingen van de Europese Commissie in de voorwaarden van die dienst.
        </p>
        <p>
          Binnen de app kunnen alleen beheerders meer zien: je e-mailadres, naam, bijnaam, rol, aanmelddatum, wanneer je voor het laatst actief was, XP en streak, en je feedback. Op
          dit moment is dat alleen de maker. Je antwoorden en losse scores zien beheerders niet.
        </p>
      </Section>

      <Section n={5} title="Bewaren en verwijderen">
        <Ul>
          <li>Hoe lang ik iets bewaar staat per doel in 2.</li>
          <li>
            <strong>Na 12 maanden zonder activiteit</strong> (niet ingelogd en geen XP verdiend, ook niet via Discord) verwijder ik je account
            automatisch, met alles wat erbij hoort.
          </li>
          <li>
            Verwijder je je account zelf, dan gaat alles direct weg: je voortgang, scores, DPD-gegevens, feedback met screenshots en je
            Discord-koppeling. Je wordt overal uitgelogd.
          </li>
          <li>Van de server worden back-ups gemaakt. Verwijderde gegevens kunnen daarin nog korte tijd staan, tot de back-up wordt vervangen.</li>
        </Ul>
      </Section>

      <Section n={6} title="Beveiliging">
        <p>
          De server staat in Nederland. Alle verbindingen zijn versleuteld (HTTPS). Er zijn geen wachtwoorden: je logt in met een eenmalige
          link. Toegangssleutels voor Discord en AI-diensten worden versleuteld opgeslagen, en het sessiecookie is niet leesbaar voor scripts.
          Gaat er toch iets mis met je gegevens, dan meld ik dat bij de Autoriteit Persoonsgegevens als dat moet, en bij jou als het een groot
          risico voor je is.
        </p>
      </Section>

      <Section n={7} title="Cookies en opslag in je browser">
        <p>De site gebruikt alleen functionele cookies, die nodig zijn om de app te laten werken. Daarom is er geen cookiebanner.</p>
        <Ul>
          <li>
            <strong>Sessiecookie</strong>: houdt je ingelogd, maximaal 30 dagen.
          </li>
          <li>
            <strong>Discord-koppelcookie</strong>: alleen tijdens het koppelen met Discord, 10 minuten.
          </li>
          <li>
            <strong>Lokale opslag</strong> op je eigen apparaat: je thema en taal, het laatst gebruikte e-mailadres op het inlogscherm, je
            gekozen reader, waar je was in een luisterles en of je de installatiemelding hebt gesloten. Dit blijft op je apparaat; je wist het
            via je browserinstellingen.
          </li>
        </Ul>
      </Section>

      <Section n={8} title="Je rechten">
        <p>Onder de AVG heb je deze rechten. Veel ervan regel je zelf in je profiel:</p>
        <Ul>
          <li>
            <strong>Inzage en overdracht</strong>: met <To to="/profile">Download mijn gegevens</To> krijg je alles in één bestand (JSON).
          </li>
          <li>
            <strong>Verbeteren</strong>: je bijnaam en taal pas je zelf aan; mail voor iets anders.
          </li>
          <li>
            <strong>Verwijderen</strong>: met <To to="/profile">Account verwijderen</To>, of los je DPD-gegevens en Discord-koppeling.
          </li>
          <li>
            <strong>Bezwaar en beperking</strong>: tegen verwerking op basis van gerechtvaardigd belang (misbruik tegengaan, feedback).
          </li>
          <li>
            <strong>Toestemming intrekken</strong>: voor DPD en Discord, wanneer je wilt. Wat al gebeurde blijft rechtmatig.
          </li>
        </Ul>
        <p>
          Voor een verzoek mail je naar <Mail />. Ik reageer binnen een maand. Om zeker te weten dat het om jouw account gaat, kan ik je vragen
          te mailen vanaf je Windesheim-adres.
        </p>
        <p>
          Ben je het niet eens met hoe ik met je gegevens omga? Dan kun je een klacht indienen bij de{" "}
          <A href={AP}>Autoriteit Persoonsgegevens</A>. Ik hoor het graag eerst zelf, dan los ik het meestal sneller op.
        </p>
      </Section>

      <Section n={9} title="Leeftijd">
        <p>
          De app is bedoeld voor studenten en medewerkers van Windesheim. Ben je jonger dan 16, vraag dan eerst toestemming aan je ouder of
          voogd.
        </p>
      </Section>

      <Section n={10} title="Wijzigingen">
        <p>
          Verandert de app op een manier die invloed heeft op je gegevens, dan pas ik deze verklaring aan. Bovenaan zie je wanneer dat voor het
          laatst gebeurde. Grote wijzigingen meld ik ook in de app. De broncode is openbaar op <A href={LEGAL.repo}>GitHub</A>, dus je kunt
          zelf controleren wat de app doet.
        </p>
      </Section>
    </LegalDoc>
  );
}

export function PrivacyEn() {
  return (
    <LegalDoc
      title="Privacy policy"
      updated={LEGAL.privacyUpdated}
      summary={
        <>
          <li>Windesheim Readers is a student project by Silke Pilon, not a Windesheim service.</li>
          <li>I keep only what the app needs: your email address, your name and your learning progress.</li>
          <li>No ads, no trackers, no analytics. I don't sell or trade your data.</li>
          <li>What you ask or explain to the AI tutor goes to an AI service without your name or email address, and isn't stored on the server.</li>
          <li>You can download all your data or delete your account at any time, from your profile.</li>
          <li>After 12 months without activity, your account is deleted automatically.</li>
        </>
      }
    >
      <Section n={1} title="Who is responsible?">
        <p>
          Windesheim Readers (this site, the app and the Discord bot) is made and run by <strong>Silke Pilon</strong>, an HBO-ICT student at
          Windesheim, as a private person. I am the controller of your data under the General Data Protection Regulation (GDPR, in Dutch: AVG).
        </p>
        <p>
          This is <strong>not an official Windesheim service</strong>. Windesheim is not responsible for this site and doesn't receive your
          data. You do sign in with your Windesheim email address, so that only students and staff can use it.
        </p>
        <p>
          Questions or requests about your data? Email <Mail />.
        </p>
        <p>This English text is a translation. If it differs from the Dutch version, the Dutch version applies.</p>
      </Section>

      <Section n={2} title="What data, why, and for how long">
        <p>For each purpose: which data I use, on what legal basis (Article 6 GDPR) and how long I keep it.</p>
        <Purpose
          title="Account and sign-in"
          data="Your email address and name (at sign-up, the part before the @, which for students is usually your student number), your role and language, and the date you were last active (for the clean-up rule in 5). A sign-in link, then a session with your IP address and browser details (user agent)."
          basis="Performance of the agreement: the app doesn't work without an account."
          keep="Your account details until your account is deleted. A sign-in link for 15 minutes, a session until it expires (at most 30 days)."
        />
        <Purpose
          title="Preventing abuse"
          data="A list of sent sign-in emails with the email address and a shortened IP address, so nobody can use the site to spam people."
          basis="Legitimate interest: protecting the site and inboxes from abuse."
          keep="2 days."
        />
        <Purpose
          title="Learning and progress"
          data="Which lessons you read, your quiz and explanation scores, your flashcard schedule, whether you got each question right or wrong, where you were in a listening lesson, your XP, streak, badges and quests, and your practice kennismetingen."
          basis="Performance of the agreement."
          keep="Until your account is deleted."
        />
        <Purpose
          title="AI features (tutor, open questions, Explain it)"
          data="The text you type is sent, together with the reader's pages, to an AI service (see 4), which returns an answer or a score. Your name and email address are not sent. The server keeps only your score and a count of how often you used the AI each day."
          basis="Performance of the agreement."
          keep="Your chat isn't stored: it's gone when you close the page. Scores until your account is deleted, the daily count for 30 days."
        >
          Don't put personal or sensitive information in your questions to the tutor.
        </Purpose>
        <Purpose
          title="Leaderboard, Quiz Battle and what others see"
          data="Your display name (your nickname, otherwise the part of your email address before the @, which for students is usually your student number), XP, streak and level."
          basis="Performance of the agreement. You can hide yourself from the leaderboard in your profile."
          keep="As long as your account exists."
        >
          In a Quiz Battle, other players always see your display name, even if you're hidden from the leaderboard. Anyone with a battle's
          link sees a preview image with the host's name, the lesson and the number of players. Pick a nickname in your profile if you'd
          rather not show your student number.
        </Purpose>
        <Purpose
          title="Real kennismetingen from DPD (optional)"
          data="The email address you use for the Datapuntendashboard (usually firstname.lastname@windesheim.nl) and your scores per kennismeting, subject and activity. The server uses DPD's sign-in link and DPD session once, in memory; they are never stored or logged."
          basis="Consent: you start the import. You withdraw it by deleting your DPD data on the kennismeting page."
          keep="Until you delete it or your account is deleted."
        />
        <Purpose
          title="Discord (optional)"
          data="When you link: your Discord ID, Discord name and the date. With Linked Roles, also encrypted access tokens (permissions: identify and role_connections.write). I send Discord your level, XP, streak, badge count and, only if you're on the leaderboard, your display name. In a channel the bot posts images with names, avatars and scores. Also: your answers to the daily question and a usage log (command, lesson, score)."
          basis="Consent: you link your account. Unlink at any time in your profile; I then revoke the tokens at Discord."
          keep="The link until you unlink or delete your account. Daily-question answers for 12 months, the usage log for 90 days. If you use the bot without linking, I keep only your Discord ID with those answers and that log."
        >
          Discord's own privacy policy applies to Discord itself.
        </Purpose>
        <Purpose
          title="Feedback and bug reports"
          data="Your message, a screenshot if you add one, and technical details: the page, app version, browser (user agent), screen size, language, theme and any error message. Admins see your name and email address with it."
          basis="Legitimate interest: fixing bugs and improving the app."
          keep="A screenshot until 90 days after your report is resolved. The message until your account is deleted."
        >
          If a report is useful, I may copy it into a public GitHub issue. That never includes your name, your email address (not even if you
          typed it in your message), your screenshot or your full browser details.
        </Purpose>
      </Section>

      <Section n={3} title="What I don't do">
        <Ul>
          <li>No ads, tracking cookies, analytics or third-party pixels. Fonts and scripts come from the site's own server.</li>
          <li>I don't sell your data or give it to others for their own purposes.</li>
          <li>No automated decisions that affect you. XP, levels and AI scores are a game and practice, not an assessment.</li>
          <li>I share nothing with Windesheim or your teachers.</li>
        </Ul>
      </Section>

      <Section n={4} title="Who else processes your data">
        <p>For a few parts I use services from other companies. They get only what they need:</p>
        <Ul>
          <li>
            <strong>Cloudflare</strong> (US): all traffic to the site goes through Cloudflare's network, for security and a fast connection.
            Cloudflare sees your IP address and your requests.
          </li>
          <li>
            <strong>Resend</strong> (US): sends the sign-in emails, with your email address and the sign-in link.
          </li>
          <li>
            <strong>Google</strong> (Gemini API, paid tier): creates study material and audio from the readers, and answers or grades what you
            ask the AI. Under the paid terms Google doesn't use that text to improve its products; it keeps it briefly to detect abuse.
          </li>
          <li>
            <strong>Anthropic</strong> (US): the same, with the Claude models. Anthropic doesn't train on this data and, under its policy,
            deletes it within 30 days.
          </li>
          <li>
            The app can also work with <strong>OpenAI</strong> or <strong>OpenRouter</strong>. I don't use them now; if I start to, I'll update
            this policy first.
          </li>
          <li>
            <strong>Discord</strong> (US): only if you use the Discord features.
          </li>
          <li>
            <strong>DPD</strong> (dpd.hbo-ict.org): only if you import your kennismetingen. The server then signs in once on your behalf.
          </li>
          <li>
            <strong>GitHub</strong> (US): only the anonymised feedback from 2.
          </li>
        </Ul>
        <p>
          When data goes to a country outside the European Economic Area, that happens under the EU-US Data Privacy Framework or the European
          Commission's standard contractual clauses in that service's terms.
        </p>
        <p>
          Inside the app, only admins can see more: your email address, name, nickname, role, sign-up date, when you were last active, XP and streak, and your feedback.
          Right now that's only the maker. Admins don't see your answers or individual scores.
        </p>
      </Section>

      <Section n={5} title="Keeping and deleting">
        <Ul>
          <li>How long I keep each kind of data is listed per purpose in 2.</li>
          <li>
            <strong>After 12 months without activity</strong> (no sign-in and no XP earned, including on Discord), your account is deleted
            automatically, with everything that belongs to it.
          </li>
          <li>
            If you delete your account yourself, everything goes right away: your progress, scores, DPD data, feedback with screenshots and your
            Discord link. You're signed out everywhere.
          </li>
          <li>The server is backed up. Deleted data can remain in a backup for a short time, until that backup is replaced.</li>
        </Ul>
      </Section>

      <Section n={6} title="Security">
        <p>
          The server is in the Netherlands. All connections are encrypted (HTTPS). There are no passwords: you sign in with a one-time link.
          Access tokens for Discord and the AI services are stored encrypted, and the session cookie can't be read by scripts. If something
          does go wrong with your data, I report it to the Dutch Data Protection Authority when required, and to you if it's a high risk for
          you.
        </p>
      </Section>

      <Section n={7} title="Cookies and storage in your browser">
        <p>The site uses only functional cookies, which the app needs to work. That's why there is no cookie banner.</p>
        <Ul>
          <li>
            <strong>Session cookie</strong>: keeps you signed in, for at most 30 days.
          </li>
          <li>
            <strong>Discord linking cookie</strong>: only while you link Discord, for 10 minutes.
          </li>
          <li>
            <strong>Local storage</strong> on your own device: your theme and language, the last email address used on the sign-in screen, the
            reader you picked, where you were in a listening lesson, and whether you closed the install prompt. It stays on your device; clear it
            in your browser settings.
          </li>
        </Ul>
      </Section>

      <Section n={8} title="Your rights">
        <p>The GDPR gives you these rights. You can handle many of them yourself in your profile:</p>
        <Ul>
          <li>
            <strong>Access and portability</strong>: <To to="/profile">Download my data</To> gives you everything in one file (JSON).
          </li>
          <li>
            <strong>Correction</strong>: change your nickname and language yourself; email me for anything else.
          </li>
          <li>
            <strong>Erasure</strong>: <To to="/profile">Delete account</To>, or delete just your DPD data or Discord link.
          </li>
          <li>
            <strong>Objection and restriction</strong>: against processing based on legitimate interest (preventing abuse, feedback).
          </li>
          <li>
            <strong>Withdrawing consent</strong>: for DPD and Discord, at any time. What already happened stays lawful.
          </li>
        </Ul>
        <p>
          To make a request, email <Mail />. I reply within one month. To make sure it's your account, I may ask you to email from your
          Windesheim address.
        </p>
        <p>
          Not happy with how I handle your data? You can complain to the Dutch Data Protection Authority (
          <A href={AP}>Autoriteit Persoonsgegevens</A>). I'd like to hear it first, though; I can usually fix it faster.
        </p>
      </Section>

      <Section n={9} title="Age">
        <p>The app is meant for Windesheim students and staff. If you're under 16, ask your parent or guardian for permission first.</p>
      </Section>

      <Section n={10} title="Changes">
        <p>
          If the app changes in a way that affects your data, I update this policy. The date at the top shows when that last happened. I also
          announce big changes in the app. The source code is public on <A href={LEGAL.repo}>GitHub</A>, so you can check what the app does
          yourself.
        </p>
      </Section>
    </LegalDoc>
  );
}
