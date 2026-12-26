# Code Redline • Road to Hexaware

A four-person crew shares one car. The event runs for 60 minutes. Race across Chennai to Hexaware in Siruseri. You can drive alone, rehearse all four seats on a laptop, or play as a squad on a private network.

## First launch

1. Install Node.js 24 LTS on the host computer. Extract the **entire** ZIP into a short path such as C:\Games. Keep the release folder beside the launcher.
2. On Windows double-click **Play-Windows.cmd**. On other systems open a terminal in this folder and run `node play.mjs --local`. The compiled game and embedded database are included. There is no npm install step for players. (Working from the Git repository instead of the ZIP? The compiled `release/` folder is not committed: run `npm ci` and `npm run portable` once first.)
3. Leave the terminal open. Visit [the game](http://localhost:2567/) in a modern WebGL 2 browser. Pick **Central**, **Marina**, **TIDEL** or **OMR** under Take the wheel to start a practice drive. If the page fails to open, try http://127.0.0.1:2567/ and check that no other launcher is using port 2567.
4. To rehearse the crew, choose **Try all four roles**, enter the private host key printed in the terminal, and open the four seats in separate tabs of the same browser profile. The clock skips to the first relay. Keep Racer visible while driving.

## Driving in Chennai

Start with the red car at [Central](http://localhost:2567/test-drive?place=central&color=c4122d). The landmark starts use the same roads, traffic and physics as the rest of Chennai. They are practice shortcuts. The multiplayer starting grid and checkpoint rules stay the same.

- Drag the wheel left or right with your left thumb. It returns to centre when you lift. Tap **Buttons** for left and right arrows. The choice is saved on this browser.
- Hold **GAS** with your right thumb and steer at the same time. Hold **BRAKE** to stop. Release and press it again at rest to reverse. On a keyboard, use the arrow keys or WASD.
- Open **Drive** for optional steering and braking help. Switch to low graphics on a slower phone. Try the night lighting from the same menu in a practice drive.

The chase camera turns toward the landmark at the start of a scenic drive, then follows your car. Using nitro widens the view.

The city uses simplified, hand-built models of Chennai Central, the Marina lighthouse and TIDEL Park. Their placement is adjusted to fit the scaled road graph. The surrounding streets use generated buildings. Traffic is simulated. See the Screenshots folder for captures from the game.

## Four friends on four devices

1. Stop any previous session with Ctrl+C. Connect a laptop and four phones to the same trusted private Wi-Fi network or hotspot that allows devices to communicate. Run **Play-LAN.cmd** or `node play.mjs`. Allow private-network access if your computer requests it. The phones only need browsers.
2. Open the printed **Players** address on each phone. On the laptop, open that address with /host appended and enter the private host key. The host QR uses the address in the browser, so localhost QR codes work only on the laptop. Use /projector for the big screen.
3. One person creates a squad as Captain and shares the lobby QR or code with the other three. They choose different roles. The Captain can swap roles and pick a starting point before the race. Each person should keep their original browser profile to rejoin.
4. When the roster is full, press **START** on the host screen. After a 10-second countdown, the first three minutes are for briefing and planning. The cars release at 03:00. Keep the server awake. Closing the launcher erases this temporary event, including results. Save certificates and letters first.
5. If phones cannot connect, check the laptop address, firewall and Wi-Fi client isolation. Separate mobile data connections need a deployed server reachable over the internet. Keep this temporary HTTP launcher on a trusted local network.

## Winning as a team

| Seat | What to do |
| --- | --- |
| Racer | Use the touch pedals or WASD / arrows, Shift for nitro and Space for the handbrake. Follow the Captain's turn cue. Hold the relay speed band for five cumulative seconds. Open Drive for optional steering and braking assistance, sound and wipers in rainy hood view. |
| Engineer | Choose Road, Eco, Sprint, Wet or Chill. Watch heat and charge. At 105°C power drops until the car cools to 88°C. Set the requested mode, solve the circuit and send your digit. Field repairs consume 30 charge. |
| Deceiver | Find the odd signal and send the second digit. Check incoming reports, scan rivals, send decoys or protect the squad. Some actions consume the same charge the Engineer needs. |
| Captain | Compare Quick, Short and Station routes. Switch back to a checkpoint route after refuelling. Call turns, order supplies and dispatch the Engineer digit followed by the Deceiver digit. |

Between 03:00 and 50:00, each 90-second relay rewards a full crew with 20 garage credits. Individual relay milestones at 1, 4 and 9 completions award badges and 5 credits each. The Captain has eight purchases. Spend carefully. **Championship points** come from the original scoring categories. Use Role tasks for the scheduled challenges and assessments. At 50:00 work through the gate together. The convoy starts at 55:00, followed by the podium and downloadable keepsakes. Role honours use the corresponding squad category score with final standing as the tiebreaker.

Quick calls work over the game connection. Optional push-to-talk uses WebRTC. Both players must join voice and permit microphone access on localhost or HTTPS. Direct peer connectivity depends on the network. Use quick calls on plain HTTP phones or when voice cannot connect. Voice is limited to teammates. The projector can replay the last eight seconds of received map positions while the race and scoreboard stay live.

## Source and event hosting

The ZIP includes editable source and a prebuilt release. From the project root with Node 24, run `npm ci`, then `npm run dev` for development. Run `npm run typecheck` and `npm test`. Browser tests use `npx playwright install chromium` followed by `npm run test:e2e`. Use `npm run portable` to rebuild the launchers' release after editing source. Rebuild with VITE_STUN_URL set if you operate a STUN service. A TURN relay is not bundled.

For an organized event use the source deployment with persistent PostgreSQL, private event secrets, HTTPS and secure WebSockets. See [the runbook](docs/RUNBOOK.md) and [scoring](docs/SCORING.md). Rehearse on the intended devices and network. The bundled server is for practice. The Chennai map uses OpenStreetMap data with simplified scenery and simulated conditions. See the in-game Credits and release/NOTICE.txt for attribution.
