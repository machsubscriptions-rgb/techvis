# TechVis: user guide to what changed in 1.0.2 and 1.0.3

## The tutorial and the practice room (new in 1.0.3)

- The first time TechVis opens in a browser it offers a tutorial. It points at each control and asks you to use it. **Not now** puts it away for good.
- **Tutorial**, top right, opens it again: start from the beginning, pick one of the five parts, or carry on where you stopped. On narrower windows the button shows only its icon, a graduation cap.
- On each step: do what the orange line says and it moves on by itself. **Do it for me** does the step, **Back** goes to the one before, and the cross ends the tutorial. If you wander off, **Take me back to it** puts the app where the step is done.
- **Open the practice room**, on the start screen, opens a small made-up loft (ten metres by eight) to try things in. A project made in it is saved like any other, and the room comes back by itself when you open that project again.
- If you take the tutorial with your own scan open, it asks at the end whether to take out what was added. Colours you changed while it ran go back too. One Undo brings it all back.

## Moving about (new in 1.0.3)

- **The controls are the same.** Every button, key and mouse move does what it did, and goes as far as it did. The movement between is smoother.
- **While you move, detail eases off if it has to.** How much depends on what your computer can draw in time. When you stop, the picture sharpens, usually within a second or so.
- **Picture quality** (Settings) now sets the most detail to use. Every level stays smooth while you move, Sharp included.
- **On a touch screen:** one finger looks around, two fingers slide the view, and spreading them pushes in.
- **On a trackpad:** pinching pushes in and out.
- **If Settings says the browser draws without the graphics card,** moving cannot be smooth until that is turned on. The message says where.

## Where your work is kept

- **Saving is automatic.** You never need to press Save: TechVis keeps each project a moment after you change it.
- **The status line says where it is kept:**
  - *Saved in this browser*: on the public site, in this browser on this computer. Another browser or computer does not see it.
  - *Saved on the TechVis server*: when TechVis is opened from a TechVis server. Every browser that can reach the server sees the same projects.
- **If a save fails**, the status line shows it in red and the File button shows a dot. Nothing is lost while the window stays open. Use **File › Save a copy as a file** to keep a copy you control.
- **Save a copy as a file** (Ctrl+S) writes a `.techvis.json` to send to someone or keep. It holds no scan: keep the scan file with it.

## Getting back to earlier work

- **File › Recent projects** lists every project kept here. Open one to carry on.
- **File › Earlier versions of this one** lists the last 20 versions of the open project, with their times. Opening one leaves the newer versions in place.
- **The same project open in two windows:** neither overwrites the other. A window with nothing unsaved follows the other's saves as they happen. When both have changed things, the changes are merged item by item and you are told; where both changed the same thing, the later change wins and the other is in Earlier versions. Only if the merge cannot be made are a window's changes kept as "(copy)", and it says so.

## Scans

- **A project remembers its scans by their contents.** If you drop a scan whose name matches but whose contents differ, TechVis asks: add it as another scan, use it in place of the old one, or cancel.
- **With a TechVis server**, a scan you add is copied to the server in the background, and the project then opens with it on any computer.
- **Set the scale** (select the scan, then Adjust scan › Set the scale from a measurement) by clicking two points and typing the real distance. If cameras, people or kit are already placed, choose:
  - **Move them with the scan**: each keeps its place on the scan, and its real size;
  - **Resize the scan only**: things you placed stay where they are;
  - **Cancel**: nothing changes.

## Without 3D graphics: the remote view

A browser with 3D graphics off (some company laptops, remote desktops, older machines) cannot draw scans. On the public site TechVis says so and explains how to turn 3D graphics on.

With a TechVis server you can open **remote.html** instead:

- **The scan is drawn on the server.** It sends you the picture.
- **Steering works as usual.** Click the picture, then steer as you normally would: drag to look, W A S D to move, click to select, drag the arrows to move things.
- **Your work is saved on the server.** It is saved as you go, and the link under **Another browser** opens the project anywhere the server can be reached.
- **Export video on the server** makes the MP4 of the cut there; download it when it is ready.

The server runs on one computer for development and demonstration. It is not yet a hosted cloud service.
