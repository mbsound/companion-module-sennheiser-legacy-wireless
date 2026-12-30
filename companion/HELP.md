## Sennheiser Legacy Wireless

Monitors and controls:

- **EM 3731, EM 3732, EM 3732 COM**, including the "-II" versions
- **Digital 9000 EM 9046**
- **NET 1**, with the receivers on its ports: EM 3532, EM 300 G2, EM 500 G2, EM 550 G2 and SR 300 IEM G2

Apart from early feedback on an EM 3732, this module has only been tried against simulated receivers. Check it with your own before relying on it.

### Setting up

1. Choose the receiver model. A "-II" is added as the model without it.
2. Choose the receiver under **Found on the Network**, or set that to _Manual_ and enter its IP address. For a NET 1, choose one that was heard, or type its address.
3. To try the module with no hardware, turn on **Simulate**.

**Update Meters Every** limits how often readings reach Companion. Feedbacks follow at the same rate; a short AF peak between two updates is still shown.

### Actions

Every setting the receiver accepts has an action with a drop-down, plus:

- **Step Frequency** and **Next / Previous Channel** (or Preset), for knobs and up/down buttons
- **Toggle**, a choice in every Off/On action
- **Store User Bank Frequency** and **Identify** (EM 3731/3732)

A frequency that is in one of the receiver's banks selects that bank and channel. Any other is stored in the receiver, **replacing what was there**: on user bank channel U.01, or the current one if the user bank is selected, or on an EM 3532 over the current channel. Step Frequency does the same. A frequency outside the receiver's range is refused. The option lists of an EM 9046 come from the receiver, so most of its actions appear after the first connection.

Transmitter settings (EM 9046 "sync" settings, NET 1 "Transmitter" and "EK" settings) are held by the receiver or the NET 1 and reach the transmitter at its next sync. Until then the variables and feedbacks show what the transmitter itself reports, where it does.

### Channel Status Display

The **Channel Status Display** feedback draws a channel's live status on a button, and is the first preset of every channel:

- **RF** on antennas A and B, on the scale of the receiver's own meter. On the EM 3731/3732 the antenna in use is lit green.
- **AF** level. Its top segment lights red at a peak.
- **Battery**, red when the transmitter warns that it is low, and a **MUTE** sign.

Choose the text and icons to show, and the text size. An SR 300 IEM G2 is a transmitter, so it shows only its AF level. The background is left clear: add other feedbacks, such as **Low Battery**, to color the button as well.

### Remote access

A receiver takes changes from one computer at a time. The module takes remote access before its first change and gives it back when the connection is disabled. Readings do not need it: they stay live while another computer holds it. Changes are then refused, and the **Remote Access Held by Another Computer** feedback is on.

### Several receivers, and other programs

Add one connection per receiver. EM 3731/3732 receivers use UDP ports 8137 and 8138, and NET 1 units use 8101 and 8107. The connections on one computer share those ports among themselves, over the local TCP port 38137.

If another program on the same computer has these ports open, such as SoundBase or Sennheiser's own software, the connection says so in its status. Some of the receiver's answers may then go to the other program: close it, or run it on another computer. If that program holds a port for itself alone, the connection cannot start until it is closed.

### Readings

RF is given in the units each receiver reports: µV and dBm for the EM 3731/3732, dBm for the EM 9046, µV for the EM 3532, and % of the receiver's meter for the G2 receivers.

An EM 3532 accepts a name but never reports it, so the module remembers the names set from here.
