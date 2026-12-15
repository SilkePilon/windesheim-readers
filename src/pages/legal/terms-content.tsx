import { LEGAL } from "@shared/legal";
import { A, LegalDoc, Mail, Section, To, Ul } from "./legal-ui";

const AGPL = "https://www.gnu.org/licenses/agpl-3.0.html";

/** Dutch is the leading text; English is a translation of it. No app providers needed (tests render it as is). */
export function TermsNl() {
  return (
    <LegalDoc
      title="Gebruiksvoorwaarden"
      updated={LEGAL.termsUpdated}
      summary={
        <>
          <li>Een gratis studentenproject, geen officiële dienst van Windesheim.</li>
          <li>Alleen voor studenten en medewerkers met een Windesheim-account. Je account is persoonlijk.</li>
          <li>Het lesmateriaal is door AI gemaakt en kan fouten bevatten. De reader en je docenten gaan altijd voor.</li>
          <li>De readers en alles wat eruit is gemaakt zijn alleen voor je eigen studie. Deel ze niet buiten de site.</li>
          <li>Gebruik de app niet tijdens een echte toets of kennismeting, en doe aardig tegen anderen.</li>
        </>
      }
    >
      <Section n={1} title="Over deze voorwaarden">
        <p>
          Deze voorwaarden gelden voor Windesheim Readers: deze site, de installeerbare app en de Discord-bot. Door in te loggen ga je ermee
          akkoord. Hoe ik met je gegevens omga staat in de <To to="/privacy">privacyverklaring</To>.
        </p>
      </Section>

      <Section n={2} title="Wie maakt dit?">
        <p>
          Windesheim Readers is een studentenproject van Silke Pilon. Het is <strong>geen officiële dienst van Windesheim</strong>, Windesheim
          heeft het niet goedgekeurd en is er niet verantwoordelijk voor. De naam Windesheim staat erbij om te laten zien voor wie de app is.
        </p>
      </Section>

      <Section n={3} title="Wie mag het gebruiken?">
        <Ul>
          <li>Iedereen met een e-mailadres op @windesheim.nl of @student.windesheim.nl.</li>
          <li>Je account is persoonlijk. Stuur je inloglink niet door en laat niemand anders op je account.</li>
          <li>Je bent zelf verantwoordelijk voor wat er met je account gebeurt.</li>
        </Ul>
      </Section>

      <Section n={4} title="Gratis en zonder garantie">
        <p>
          De app is gratis en wordt aangeboden zoals hij is. Ik doe mijn best om hem goed te laten werken, maar kan niet beloven dat hij altijd
          beschikbaar is of zonder fouten werkt. Ik kan functies veranderen of weghalen, en de app kan ooit stoppen. Als dat gebeurt, probeer ik
          het van tevoren te melden, zodat je je gegevens kunt downloaden.
        </p>
      </Section>

      <Section n={5} title="AI-inhoud kan fout zijn">
        <p>
          Lessen, samenvattingen, flashcards, vragen, luisterlessen, antwoorden van de tutor en beoordelingen worden door AI gemaakt uit de
          reader. Ze kunnen fouten bevatten of dingen weglaten.
        </p>
        <Ul>
          <li>
            <strong>De reader, je docenten en de officiële informatie van Windesheim gaan altijd voor.</strong>
          </li>
          <li>Een score op een oefenkennismeting is geen voorspelling van je echte resultaat.</li>
          <li>Gebruik de app als extra oefening, niet als je enige bron.</li>
        </Ul>
        <p>Zie je een fout? Meld hem via de feedbackknop, dan kan ik hem verbeteren.</p>
      </Section>

      <Section n={6} title="Readers en lesmateriaal">
        <p>
          De readers en de inhoud die eruit is gemaakt (lessen, vragen, flashcards, samenvattingen en audio) vallen onder het auteursrecht van
          hun makers en van Windesheim. Ze zijn <strong>niet open source</strong>: ze staan niet in de broncode op GitHub. Op de site zie je ze
          alleen als je inlogt met een Windesheim-account. Via de Discord-bot kunnen ook mensen zonder account vragen en luisterlessen gebruiken,
          maar alleen in een Discord-server waar de bot is toegevoegd.
        </p>
        <p>Je mag ze gebruiken voor je eigen studie, binnen de app. Je mag ze niet:</p>
        <Ul>
          <li>kopiëren, in bulk downloaden of met software uitlezen;</li>
          <li>delen, publiceren of verkopen, ook niet in een groepschat of op een andere site;</li>
          <li>in een andere app of AI-dienst stoppen;</li>
          <li>via de bot beschikbaar maken voor mensen buiten Windesheim: voeg de bot alleen toe aan servers van Windesheim-studenten, zoals die van je klas.</li>
        </Ul>
        <p>
          Ben je rechthebbende en vind je dat iets hier niet hoort? Mail naar <Mail />, dan haal ik het snel weg.
        </p>
      </Section>

      <Section n={7} title="De broncode">
        <p>
          De broncode van de app is open source onder de <A href={AGPL}>GNU Affero General Public License v3.0</A> (AGPL-3.0) en staat op{" "}
          <A href={LEGAL.repo}>GitHub</A>. Die licentie geldt alleen voor de code, niet voor de readers, het lesmateriaal of de gegevens van
          gebruikers. Host je de app zelf, dan ben je zelf verantwoordelijk voor die versie en voor de rechten op de readers die je erin zet.
        </p>
      </Section>

      <Section n={8} title="Gedragsregels">
        <p>Je gebruikt de app niet om:</p>
        <Ul>
          <li>
            te frauderen, zoals tijdens een echte toets, tentamen of kennismeting. De regels van Windesheim (zoals de onderwijs- en
            examenregeling) blijven gelden;
          </li>
          <li>anderen te kwetsen, te pesten of na te doen, bijvoorbeeld met je bijnaam, in een Quiz Battle of op Discord;</li>
          <li>limieten te omzeilen, de site of de bot aan te vallen, te overbelasten of met scripts te gebruiken;</li>
          <li>de AI te gebruiken voor dingen die niets met studeren te maken hebben, of om schadelijke inhoud te maken;</li>
          <li>het account of de DPD-link van iemand anders te gebruiken.</li>
        </Ul>
        <p>
          Vind je een beveiligingsprobleem? Mail het naar <Mail /> in plaats van het te gebruiken of openbaar te maken.
        </p>
      </Section>

      <Section n={9} title="Wat je zelf toevoegt">
        <p>
          Je bijnaam en feedback blijven van jou. Door feedback te sturen mag ik die gebruiken om de app te verbeteren, ook in een openbare
          GitHub-issue zonder je naam en e-mailadres (zie de <To to="/privacy">privacyverklaring</To>).
        </p>
      </Section>

      <Section n={10} title="Discord en DPD">
        <p>
          Voor de Discord-functies gelden ook de voorwaarden van Discord. Bij de DPD-import haal je alleen je eigen resultaten op: je geeft de
          server toestemming om één keer namens jou bij DPD in te loggen.
        </p>
      </Section>

      <Section n={11} title="Je account beëindigen">
        <Ul>
          <li>
            Je kunt je account altijd verwijderen in je <To to="/profile">profiel</To>.
          </li>
          <li>
            Overtreed je deze voorwaarden, dan kan ik je bijnaam weghalen of je account blokkeren of verwijderen. Bij iets kleins waarschuw ik
            eerst.
          </li>
          <li>Een account zonder activiteit in 12 maanden wordt automatisch verwijderd.</li>
        </Ul>
      </Section>

      <Section n={12} title="Aansprakelijkheid">
        <p>
          De app is gratis en een hobbyproject. Voor zover de wet dat toestaat ben ik niet aansprakelijk voor schade door het gebruik van de app,
          door fouten in de inhoud, doordat de app niet beschikbaar is of doordat gegevens verloren gaan. Dat geldt niet bij opzet of grove
          nalatigheid.
        </p>
      </Section>

      <Section n={13} title="Wijzigingen en toepasselijk recht">
        <p>
          Ik kan deze voorwaarden aanpassen. Bovenaan zie je wanneer dat voor het laatst gebeurde, en grote wijzigingen meld ik in de app. Op
          deze voorwaarden is Nederlands recht van toepassing. Vragen? Mail naar <Mail />.
        </p>
      </Section>
    </LegalDoc>
  );
}

export function TermsEn() {
  return (
    <LegalDoc
      title="Terms of service"
      updated={LEGAL.termsUpdated}
      summary={
        <>
          <li>A free student project, not an official Windesheim service.</li>
          <li>Only for students and staff with a Windesheim account. Your account is personal.</li>
          <li>The study material is made by AI and can contain mistakes. The reader and your teachers always come first.</li>
          <li>The readers and everything made from them are for your own study only. Don't share them outside the site.</li>
          <li>Don't use the app during a real test or kennismeting, and be kind to others.</li>
        </>
      }
    >
      <Section n={1} title="About these terms">
        <p>
          These terms apply to Windesheim Readers: this site, the installable app and the Discord bot. By signing in you agree to them. How I
          handle your data is in the <To to="/privacy">privacy policy</To>. This English text is a translation; if it differs from the Dutch
          version, the Dutch version applies.
        </p>
      </Section>

      <Section n={2} title="Who makes this?">
        <p>
          Windesheim Readers is a student project by Silke Pilon. It is <strong>not an official Windesheim service</strong>; Windesheim hasn't
          approved it and isn't responsible for it. The Windesheim name is there to show who the app is for.
        </p>
      </Section>

      <Section n={3} title="Who can use it?">
        <Ul>
          <li>Anyone with an email address at @windesheim.nl or @student.windesheim.nl.</li>
          <li>Your account is personal. Don't forward your sign-in link or let anyone else use your account.</li>
          <li>You're responsible for what happens with your account.</li>
        </Ul>
      </Section>

      <Section n={4} title="Free and without guarantees">
        <p>
          The app is free and provided as is. I do my best to keep it working well, but I can't promise it's always available or free of
          errors. I can change or remove features, and the app may stop one day. If that happens, I'll try to announce it in advance so you can
          download your data.
        </p>
      </Section>

      <Section n={5} title="AI content can be wrong">
        <p>
          Lessons, summaries, flashcards, questions, listening lessons, tutor answers and grading are made by AI from the reader. They can
          contain mistakes or leave things out.
        </p>
        <Ul>
          <li>
            <strong>The reader, your teachers and Windesheim's official information always come first.</strong>
          </li>
          <li>A score on a practice kennismeting is not a prediction of your real result.</li>
          <li>Use the app as extra practice, not as your only source.</li>
        </Ul>
        <p>Spotted a mistake? Report it with the feedback button so I can fix it.</p>
      </Section>

      <Section n={6} title="Readers and study material">
        <p>
          The readers and the content made from them (lessons, questions, flashcards, summaries and audio) are protected by the copyright of
          their authors and of Windesheim. They are <strong>not open source</strong>: they aren't in the source code on GitHub. On the site you
          can only see them after signing in with a Windesheim account. Through the Discord bot, people without an account can also use
          questions and listening lessons, but only in a Discord server the bot has been added to.
        </p>
        <p>You may use them for your own study, inside the app. You may not:</p>
        <Ul>
          <li>copy them, download them in bulk or extract them with software;</li>
          <li>share, publish or sell them, including in a group chat or on another site;</li>
          <li>put them into another app or AI service;</li>
          <li>make them available to people outside Windesheim through the bot: only add the bot to servers of Windesheim students, such as your class's.</li>
        </Ul>
        <p>
          Are you a rights holder and think something doesn't belong here? Email <Mail /> and I'll take it down quickly.
        </p>
      </Section>

      <Section n={7} title="The source code">
        <p>
          The app's source code is open source under the <A href={AGPL}>GNU Affero General Public License v3.0</A> (AGPL-3.0) and is on{" "}
          <A href={LEGAL.repo}>GitHub</A>. That license covers only the code, not the readers, the study material or users' data. If you host
          the app yourself, you're responsible for that copy and for the rights to the readers you put in it.
        </p>
      </Section>

      <Section n={8} title="Rules of conduct">
        <p>You don't use the app to:</p>
        <Ul>
          <li>
            commit fraud, such as during a real test, exam or kennismeting. Windesheim's rules (such as the education and examination
            regulations) still apply;
          </li>
          <li>hurt, bully or impersonate others, for example with your nickname, in a Quiz Battle or on Discord;</li>
          <li>get around limits, attack or overload the site or the bot, or use them with scripts;</li>
          <li>use the AI for things unrelated to studying, or to create harmful content;</li>
          <li>use someone else's account or DPD link.</li>
        </Ul>
        <p>
          Found a security problem? Email it to <Mail /> instead of using it or making it public.
        </p>
      </Section>

      <Section n={9} title="What you add">
        <p>
          Your nickname and feedback stay yours. By sending feedback you let me use it to improve the app, including in a public GitHub issue
          without your name and email address (see the <To to="/privacy">privacy policy</To>).
        </p>
      </Section>

      <Section n={10} title="Discord and DPD">
        <p>
          Discord's terms also apply to the Discord features. With the DPD import you fetch only your own results: you allow the server to sign
          in to DPD once on your behalf.
        </p>
      </Section>

      <Section n={11} title="Ending your account">
        <Ul>
          <li>
            You can delete your account at any time in your <To to="/profile">profile</To>.
          </li>
          <li>
            If you break these terms, I can remove your nickname or block or delete your account. For something small I'll warn you first.
          </li>
          <li>An account with no activity for 12 months is deleted automatically.</li>
        </Ul>
      </Section>

      <Section n={12} title="Liability">
        <p>
          The app is free and a hobby project. As far as the law allows, I'm not liable for damage from using the app, from mistakes in the
          content, from the app being unavailable or from lost data. This doesn't apply in case of intent or gross negligence.
        </p>
      </Section>

      <Section n={13} title="Changes and governing law">
        <p>
          I can change these terms. The date at the top shows when that last happened, and I announce big changes in the app. Dutch law applies
          to these terms. Questions? Email <Mail />.
        </p>
      </Section>
    </LegalDoc>
  );
}
