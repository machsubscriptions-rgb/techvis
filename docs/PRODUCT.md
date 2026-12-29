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

## Export (new on 29 December)

- **Save to:** the bar at the top of Export says where files go. **Choose a folder…** changes it for every export from then on; **Use Downloads** goes back. This needs Chrome or Edge; other browsers save to their Downloads folder. After a restart the browser may ask once more whether TechVis may write there. If the folder is gone or not allowed, the file goes to Downloads and the message says so.
- **File names:** the project and what it is, or with today's date, or with a version number you set.
- **Previs video:** choose which shots, the size, the quality and the shape, then **Export video**. It says how long and roughly how big the file will be. Small is for messages, Best for a big screen.
- **When it is done** you can watch it, press **Share…** to hand the file to another app on this computer, save another copy, or open WhatsApp or Email with the message written. TechVis itself sends nothing anywhere.
- **Web page for stakeholders** makes one `.html` file with a small HD video, the shots and the floor plan in it. Send it or put it on a drive; whoever opens it needs only a browser.
- **Storyboard**, **A picture of every shot**, **Shot list**, **Shooting day**, **Floor plan**, **Measurements**, **For the editor** and **Project file** each have a card.
- **Crew pack** puts what you tick into one ZIP. The ticks are remembered.

## Moving, turning and scaling things (new on 29 December)

- Select something. **Drag an arrow** to move along one line, the small **square** between two arrows to slide on a plane, the **ball** to move freely.
- The **bar over the view** changes to **Rotate** or **Scale**, and between **World** (the scan's directions) and **Local** (the thing's own). With something selected, tapping W, E or R does the same; held down, W and E still fly.
- **Steps:** the numbers on the bar snap moves to a distance and turns to an angle. Ctrl turns snapping on or off for one drag.
- **Snap to ground** keeps what you drag on the floor under it. It is off until you press it. **Drop to ground** puts the thing down once; so does End, when no shot's timeline is open (there, End goes to the end of the shot).
- **Alt-drag** an arrow to drag a copy away. **Esc** in the middle of a drag puts it back.

## Measuring (new on 29 December)

- Click **Measure** (M). The bar over the view offers **Distance**, **Object to object**, **Height** and **Path**. Point and click; the figure shows as you point.
- **Object to object** is for how far two things are apart: click a person, a thing or a camera, then another one. Click them in the view, by their names, or in the list on the left. **Measure from here**, in the panel of any of them, starts it with that one.
  - The panel then lets you choose **Closest points** (the gap between them, from their real shapes: a hand held out counts) or **Middle to middle** (a person's eyes, a camera's lens). It also lets you pick another one for From or To.
  - It follows them both: when you move one, when somebody walks, when the camera travels. Things that meet read "Touching".
  - Remove one of the two and it becomes an ordinary distance, where it was.
- **Straight**, or Shift, keeps the line level or upright. Backspace takes back a point; Enter or a double-click ends a path; clicking its first point closes it and gives the area.
- Drag an end to correct it. An end put on a camera or a person, or on their name, stays on it when they move. The area is that of the shape itself, so a wall or a window can be measured too.
- The panel gives the distance along the floor, the rise and the slope. The buttons on the list copy them all, or hide them in the view.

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
