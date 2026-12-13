# Testing PaySplit end to end

This section walks you through the whole product in about 15 minutes, with no coding. You play two people:

- **The customer**, who signs up, verifies their identity and sets up rules for their salary.
- **The employer (admin)**, who pays the customer's salary. PaySplit then splits it automatically.

> **Before you start:** the server runs on a free plan and goes to sleep when nobody uses it. The first request can take about 50 seconds while it wakes up. That's normal.

## What you need

1. **Postman** (free): download it from [postman.com/downloads](https://www.postman.com/downloads/). Postman is an app for sending requests to an API and seeing the answers.
2. **An email address you can open.** A verification link is sent there. Gmail tip: `yourname+paysplit1@gmail.com` arrives in your normal inbox but counts as a new account, so you can repeat the test with `+paysplit2`, and so on.
3. **A photo of a face** (JPEG or PNG, under about 2 MB) for the identity check. It is sent once for checking and never stored.
4. **The reviewer admin login:**

   | | |
   |---|---|
   | Admin email | `admin@gmail.com` |
   | Admin password | `Admin12345.` |

   This is a sandbox demo account. Everything runs in test mode and no real money moves.

## Step 1: Load the requests into Postman

1. Download [paysplit.postman_collection.json](paysplit.postman_collection.json) from this repository (open it on GitHub and click **Download raw file**).
2. In Postman, click **Import** at the top left and choose that file.
3. A collection called **PaySplit API** appears on the left, with folders numbered **0** to **9**. Each folder holds requests, and you'll run them from top to bottom.

## Step 2: Turn your photo into text

The API receives the selfie as text (called "base64"). Open a terminal in the folder that has your photo and run the command for your computer. The macOS and Windows commands copy the result straight to your clipboard.

```bash
# macOS
base64 -i selfie.jpg | tr -d '\n' | pbcopy

# Linux (copy the long output it prints)
base64 -w 0 selfie.jpg

# Windows (PowerShell)
[Convert]::ToBase64String([IO.File]::ReadAllBytes("selfie.jpg")) | Set-Clipboard
```

Replace `selfie.jpg` with your file's name. The result is one very long line of letters and numbers.

## Step 3: Fill in your details

1. Click the **PaySplit API** collection name, then open the **Variables** tab.
2. Type into the **Current value** column. Current values stay on your computer; Initial values are shared to Postman's cloud.

   | Variable | What to enter |
   |---|---|
   | `customerEmail` | Your email, e.g. `yourname+paysplit1@gmail.com` |
   | `customerPassword` | A password with 8+ characters, an upper case letter, a lower case letter and a number, e.g. `Password1.` |
   | `adminEmail` | `admin@gmail.com` |
   | `adminPassword` | `Admin12345.` |
   | `selfieBase64` | Paste the text from Step 2 |

   Leave every other variable empty. Postman fills them in as you go: login requests save their tokens, and create requests save the new ids.
3. Press **Save** (Cmd/Ctrl + S), then **close the Variables tab**. If it stays open and you save it again later, it wipes the values Postman saved for you.

## Step 4: Run the test

To run a request, click it in the left panel, then click the blue **Send** button. The answer appears in the bottom half of the screen, with a status such as **200 OK** or **201 Created**. A number starting with 2 means success.

All money amounts are in **kobo** (₦1 = 100 kobo), so `60000000` means ₦600,000.

**Part 1: The customer signs up**

| # | Folder → request | What it does | What you should see |
|---|---|---|---|
| 1 | 0 → **Health check** | Wakes the server and checks it's running | `200`, `"status": "ok"` |
| 2 | 1 → **Sign up** | Creates the customer account | `201`, "Check your email for a verification link." |
| 3 | *Your inbox* | Open "Verify your PaySplit email" and click the link. Check spam too. | A page saying **Email verified** |
| 4 | 1 → **Log in (customer)** | Logs in; Postman saves the login token | `200` and an `accessToken` |
| 5 | 1 → **Me (onboarding progress)** | Shows what's done and what's still locked | `emailVerified: true`, `kycApproved: false` |

**Part 2: Identity check (KYC) and salary account**

| # | Folder → request | What it does | What you should see |
|---|---|---|---|
| 6 | 2 → **Verify identity (BVN)** | Checks a BVN with Dojah. `22222222222` is Dojah's test BVN | `200` |
| 7 | 2 → **Selfie liveness check** | Matches your selfie to the BVN and checks it's a live person | `"status": "APPROVED"` |
| 8 | 2 → **Create salary account** | Flutterwave gives the customer a dedicated bank account for their salary | A bank name and account number |

Money can't move until this step is approved. Try **5 → Activate wallet rule** before step 7 and you'll get `403` with `KYC_REQUIRED`.

**Part 3: Decide where the salary goes**

| # | Folder → request | What it does | What you should see |
|---|---|---|---|
| 9 | 3 → **Create wallet** | A savings pot called "Emergency fund" | `201` |
| 10 | 4 → **Create beneficiary** | Adds "Mum", a test bank account. Flutterwave confirms the account name first | `201`, with the account number masked |
| 11 | 5 → **Create wallet rule (20%)** | "Put 20% of my salary into Emergency fund" | `201`, status `DRAFT` |
| 12 | 5 → **Create beneficiary rule (NGN 50,000)** | "Send ₦50,000 to Mum" | `201`, status `DRAFT` |
| 13 | 5 → **Activate wallet rule**, then **Activate beneficiary rule** | Turns both rules on | Both `ACTIVE` |
| 14 | 5 → **Preview split** | Shows what would happen with the salary, without moving money | ₦120,000 to the wallet, ₦50,000 to Mum, ₦430,000 left |

**Part 4: The employer pays the salary (admin)**

| # | Folder → request | What it does | What you should see |
|---|---|---|---|
| 15 | 6 → **Log in (admin)** | Logs in as the admin; Postman saves a separate admin token | `200` |
| 16 | 6 → **Find customer** | Finds your customer by email | Your customer, with `"payIn": { "eligible": true }` |
| 17 | 6 → **Send test salary pay-in (NGN 600,000)** | Sends ₦600,000 through a real Flutterwave test payment | `201`, `"status": "REQUESTED"` |
| 18 | 6 → **Pay-in status and split breakdown** | Checks the payment. **Send it again every 20 seconds** | Within about a minute: `"status": "CONFIRMED"`, with the split: ₦120,000 to the wallet, ₦50,000 to Mum |

When Flutterwave confirms the payment, PaySplit records the salary and splits it automatically. Nobody presses a button.

**Part 5: The customer checks the result**

You don't need to log in again. Customer requests still use the customer's saved token.

| # | Folder → request | What it does | What you should see |
|---|---|---|---|
| 19 | 8 → **Dashboard** | The customer's overview | Salary received ₦600,000, balances, recent split |
| 20 | 8 → **Transactions** | Every money movement | Salary received, wallet allocation, and the transfer to Mum with `"status": "SUCCESS"` |
| 21 | 8 → **Receipt (PDF)** | A receipt for the transfer to Mum. Click the arrow next to Send → **Send and Download** | A PDF receipt |
| 22 | 8 → **Statement (CSV)** | A statement for this month so far | A table that opens in Excel or Sheets |
| 23 | 8 → **Notifications** | In-app messages (the same events were also emailed) | Salary received, split finished, transfer successful |
| 24 | 7 → **Split executions** | The history of splits | One automatic split for this salary |

**Part 6: Safety checks**

| # | Folder → request | What it proves | What you should see |
|---|---|---|---|
| 25 | 9 → **Customer cannot use admin routes** | Customers can't use admin features | `403` |
| 26 | 9 → **No token** | You must be logged in | `401` |
| 27 | 9 → **Money move without Idempotency-Key** | Money-moving requests need a unique key, so a retried request can't pay twice | `400` |
| 28 | 7 → **Run split manually**, sent twice with the same key | In **Headers**, change `{{$guid}}` to a fixed value like `my-test-run-1`, then click Send twice | The same answer both times. The second send moves no extra money |

## If something doesn't work

| Problem | What to do |
|---|---|
| The first request is slow or times out | The server was asleep. Wait a minute and send it again |
| `401 Unauthorized` | The login has expired (it lasts 15 minutes). Send **Log in (customer)** or **Log in (admin)** again |
| No verification email | Check spam. Or send **1 → Resend verification email** |
| Sign up or log in fails for your email | That email was already used. Use a new alias (`+paysplit2`) in `customerEmail` |
| The pay-in stays `REQUESTED` | Wait a minute and check again; a background job confirms it |
| The transfer to Mum stays `PENDING` | Send **Transactions** again after a minute; the transfer is confirmed in the background |

## Prefer a browser?

Everything is also available in Swagger at [/docs](https://paysplit-api-vxho.onrender.com/docs). Click **Authorize** and paste the `accessToken` from the login response. Swagger doesn't save tokens or ids for you, so Postman is easier.

Back to the [README](../README.md).
