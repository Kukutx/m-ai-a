### Changed

- **The library that sends e-mail is at its new major version, nodemailer 11.1.0.** It no longer repairs an address that is
  not one (two `@`, a space in the domain, text after the address): that e-mail is not sent. The person who asked for it
  gets the link to hand over, as with any e-mail that could not be sent, and a reminder waits as for an address the mail
  server refused; e-mails to the others go. Every form of the consoles already refused such addresses: one can come only
  from an organization's own sign-in service.
- **`MAIL_FROM`: any name before the address is taken as it is written**, also with brackets, colons or commas. If its
  address is not one, no e-mail goes and the log says `Invalid sender`.

## Per i clienti
