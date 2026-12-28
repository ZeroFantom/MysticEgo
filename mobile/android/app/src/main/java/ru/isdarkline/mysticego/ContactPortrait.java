package ru.isdarkline.mysticego;

import android.content.Context;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.TextView;

/** Decorative layers are excluded from TalkBack. The enclosing row announces the contact. */
final class ContactPortrait extends FrameLayout {
    private final TextView initials;
    private final ImageView photo;
    private final boolean large;
    private final int[][] colors={{0xff5d3cab,0xff884e9f},{0xff254277,0xff255d82},
        {0xff96355c,0xff6a396a},{0xff18564f,0xff28646f},{0xff533888,0xff364580}};

    ContactPortrait(Context context){this(context,false);}
    ContactPortrait(Context context,boolean large){
        super(context);
        this.large=large;
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        int inset=MysticUi.dp(context,large?4:1);
        setPadding(inset,inset,inset,inset);
        setBackground(circle(new int[]{0xfff7dcff,0xff9365de,0xff584086,0xffc099ff}));
        initials=new TextView(context);
        initials.setGravity(Gravity.CENTER);
        initials.setTextSize(large?29:16);
        initials.setTextColor(Color.WHITE);
        initials.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        initials.setSingleLine();
        addView(initials,new FrameLayout.LayoutParams(-1,-1));
        photo=new ImageView(context);
        photo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        photo.setBackground(circle(new int[]{Color.TRANSPARENT,Color.TRANSPARENT}));
        photo.setClipToOutline(true);
        addView(photo,new FrameLayout.LayoutParams(-1,-1));
    }

    private static GradientDrawable circle(int[] colors){
        GradientDrawable shape=new GradientDrawable(GradientDrawable.Orientation.TL_BR,colors);
        shape.setShape(GradientDrawable.OVAL);
        return shape;
    }
    private static String initial(String word){
        if(word.isEmpty())return "";
        int unit=word.codePointAt(0);
        return Character.isLetter(unit)?new String(Character.toChars(Character.toUpperCase(unit))):"";
    }
    void bind(PhoneBook.Contact contact,ContactPhotos loader,AuditCardBridge.Peer audit){
        String[] parts=contact.name.trim().split("\\s+");
        String text=initial(parts[0])+(parts.length>1?initial(parts[parts.length-1]):"");
        initials.setText(text.isEmpty()?"✦":text);
        initials.setBackground(circle(colors[Math.floorMod(contact.name.hashCode(),colors.length)]));
        // Revoke the old in-flight Contacts request before substituting the verified portrait.
        if(audit!=null&&audit.portrait!=0){
            loader.load(null,photo,large);
            photo.setImageResource(audit.portrait);
        }else loader.load(contact,photo,large);
    }

    /** The header artwork is local. No photo, identity or rank is baked into the decoration. */
    static final class Sky extends FrameLayout {
        private final Paint brush=new Paint(Paint.ANTI_ALIAS_FLAG);
        private final float scale;
        private final Path star=new Path();
        private static final int[] TILTS={-12,13};
        private RadialGradient glow;
        Sky(Context context){
            super(context);
            scale=getResources().getDisplayMetrics().density;
            setWillNotDraw(false);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }
        @Override protected void onSizeChanged(int width,int height,int oldWidth,int oldHeight){
            super.onSizeChanged(width,height,oldWidth,oldHeight);
            glow=new RadialGradient(width/2f,height/2f,148*scale,0x885d4199,0x00272336,Shader.TileMode.CLAMP);
        }
        @Override protected void onDraw(Canvas canvas){
            super.onDraw(canvas);
            float x=getWidth()/2f,y=getHeight()/2f;
            brush.setStyle(Paint.Style.FILL);
            brush.setShader(glow);
            canvas.drawRect(0,0,getWidth(),getHeight(),brush);
            brush.setShader(null);brush.setStyle(Paint.Style.STROKE);brush.setStrokeWidth(scale*.8f);
            for(int tilt:TILTS){
                canvas.save();canvas.rotate(tilt,x,y);brush.setColor(0x608971b9);
                canvas.drawOval(x-132*scale,y-28*scale,x+132*scale,y+28*scale,brush);
                canvas.restore();
            }
            brush.setStyle(Paint.Style.FILL);
            for(int i=0;i<24;i++){
                float sx=x+(i%2==0?1:-1)*(57+(i*31)%108)*scale;
                float sy=y+((i*37)%86-43)*scale;
                brush.setColor(i%4==0?0xffead1ff:0x999985c6);
                if(i%4==0){
                    star.rewind();
                    for(int j=0;j<8;j++){
                        double a=j*Math.PI/4;float r=scale*(j%2==0?4f:1.35f);
                        if(j!=0)star.lineTo(sx+r*(float)Math.cos(a),sy+r*(float)Math.sin(a));
                        if(j==0)star.moveTo(sx+r,sy);
                    }
                    star.close();canvas.drawPath(star,brush);
                }else canvas.drawCircle(sx,sy,scale,brush);
            }
        }
    }
}
