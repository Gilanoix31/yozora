import java.awt.*;
import java.awt.geom.*;
import java.awt.image.BufferedImage;
import java.io.File;
import javax.imageio.ImageIO;

public class Icon {
    public static void main(String[] args) throws Exception {
        File out = new File(args.length > 0 ? args[0] : "res/mipmap-xxhdpi/ic_launcher.png");
        out.getParentFile().mkdirs();
        int s = 512;
        BufferedImage img = new BufferedImage(s, s, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);

        // background
        g.setPaint(new GradientPaint(0, 0, new Color(0x0B0716), s, s, new Color(0x160B26)));
        g.fill(new RoundRectangle2D.Float(0, 0, s, s, 118, 118));

        // glow
        g.setPaint(new RadialGradientPaint(new Point((int) (s * 0.5), (int) (s * 0.36)), s * 0.62f,
                new float[]{0f, 1f},
                new Color[]{new Color(255, 255, 255, 30), new Color(255, 255, 255, 0)}));
        g.fill(new RoundRectangle2D.Float(0, 0, s, s, 118, 118));

        // crescent: big disc minus offset disc
        Shape disc = new Ellipse2D.Float(96, 96, 320, 320);
        Shape bite = new Ellipse2D.Float(190, 62, 320, 320);
        Area moon = new Area(disc);
        moon.subtract(new Area(bite));

        g.setPaint(new LinearGradientPaint(96, 96, 416, 416,
                new float[]{0f, 0.55f, 1f},
                new Color[]{new Color(0xFF4D8D), new Color(0xB044F5), new Color(0x7C5CFF)}));
        g.fill(moon);

        // soft inner stars
        g.setColor(new Color(255, 255, 255, 120));
        g.fill(new Ellipse2D.Float(372, 130, 9, 9));
        g.fill(new Ellipse2D.Float(400, 210, 6, 6));
        g.setColor(new Color(255, 255, 255, 64));
        g.fill(new Ellipse2D.Float(340, 78, 5, 5));

        // play triangle nested in the crescent's curve
        Path2D tri = new Path2D.Float();
        tri.moveTo(214, 190);
        tri.lineTo(214, 322);
        tri.lineTo(322, 256);
        tri.closePath();
        g.setColor(new Color(0x0B0716));
        g.fill(tri);
        g.setColor(new Color(255, 255, 255, 235));
        g.setStroke(new BasicStroke(7f, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
        g.draw(tri);

        g.dispose();
        ImageIO.write(img, "png", out);
        System.out.println("wrote " + out + " " + out.length() + " bytes");
    }
}
