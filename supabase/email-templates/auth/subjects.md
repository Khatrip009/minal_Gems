# Supabase Auth email subjects

Configure these subject lines in Supabase Dashboard → Authentication → Emails. The HTML files are in this same directory.

| Supabase template | Suggested subject | HTML file |
|---|---|---|
| Confirm signup | Confirm your Minal Gems email address | `confirm-signup.html` |
| Invite user | You are invited to Minal Gems | `invite-user.html` |
| Magic link | Your Minal Gems sign-in link | `magic-link.html` |
| Reset password | Reset your Minal Gems password | `reset-password.html` |
| Change email address | Confirm your new Minal Gems email address | `change-email.html` |
| Reauthentication | Your Minal Gems verification code | `reauthentication.html` |
| Password changed notification | Your Minal Gems password was changed | `password-changed-notification.html` |
| Email changed notification | Your Minal Gems email address was changed | `email-changed-notification.html` |

The password-changed and email-changed notification templates are security notifications, not sign-in templates. Enable the corresponding notification switches in Supabase Auth before expecting them to send.
